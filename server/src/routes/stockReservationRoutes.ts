import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { authenticateRequest, canPrice, userCan } from '../middleware/auth.js';
import { sendError } from '../middleware/errorHandler.js';
import {
  addRolls, cancelReservation, createReservation, extendReservation, getOrderReservationSummary, getReservationDetail, getRollReservationInfo,
  linkOrder, listReservations, removeRolls, reservationCreateSchema, reservationUpdateSchema, RESERVATION_STATUSES, updateReservation,
} from '../services/stockReservationService.js';

/**
 * إدارة حجوزات البضاعة (/api/stock-reservations). الصلاحيات مركزية بوحدة inventory.reservations:
 * GET=عرض، POST=إضافة، PATCH=تعديل (أتواب/أوردر/تمديد/بيانات)، /cancel=حذف/إلغاء. لا أسعار في هذه الاستجابات.
 * كل استعلام مقيَّد بشركة المستخدم (الفرع). تجاوز كمية الأوردر يحتاج صلاحية اعتماد محاسبية أو مدير.
 */
const uuid = z.string().uuid();

function handle(reply: FastifyReply, e: unknown) {
  const err = e as { code?: string; message?: string };
  if (err.code === 'VALIDATION') return sendError(reply, 400, err.message ?? 'بيانات غير صالحة', 'VALIDATION');
  if (err.code === 'OVER_ORDER') return sendError(reply, 409, err.message ?? 'تجاوز كمية الأوردر', 'OVER_ORDER');
  if (err.code === 'NOT_FOUND') return sendError(reply, 404, err.message ?? 'غير موجود', 'NOT_FOUND');
  if (err.code === 'INVALID_STATE' || err.code === 'INVALID_STOCK') return sendError(reply, 409, err.message ?? 'حالة غير صالحة', 'INVALID_STATE');
  if ((e as { code?: string }).code === '23505') return sendError(reply, 409, 'التوب محجوز لمرجع آخر الآن', 'INVALID_STATE');
  throw e;
}

async function tx<T>(fn: (c: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

const csv = (v?: string) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);
const bool = (v?: string) => (v === 'true' ? true : v === 'false' ? false : undefined);

export const stockReservationRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticateRequest);
  app.addHook('preHandler', async (req, reply) => {
    const p = req.params as { id?: string; orderId?: string } | undefined;
    for (const v of [p?.id, p?.orderId]) if (v && !uuid.safeParse(v).success) return sendError(reply, 400, 'معرّف غير صالح', 'VALIDATION');
  });
  const canOverride = (req: { user?: Parameters<typeof canPrice>[0] }) => canPrice(req.user, 'inventory.reservations_accounting');

  app.get('/', async (req, reply) => {
    const { companyId } = req.user!;
    const q = req.query as Record<string, string>;
    reply.header('Cache-Control', 'no-store');
    const statuses = csv(q.status)?.filter((s) => (RESERVATION_STATUSES as readonly string[]).includes(s));
    const db = await getPool().connect();
    try {
      return {
        ok: true,
        data: await listReservations(db, companyId, {
          search: q.search, customerId: q.customerId, warehouseId: q.warehouseId, userId: q.userId, statuses, dateFrom: q.dateFrom, dateTo: q.dateTo,
          minAgeDays: q.minAgeDays ? Number(q.minAgeDays) : undefined, overdue: bool(q.overdue) || undefined, orderLinked: bool(q.orderLinked),
          pendingAccounting: bool(q.pendingAccounting) || undefined, materialId: q.materialId, colorId: q.colorId, sort: q.sort === 'asc' ? 'asc' : 'desc',
          ids: csv(q.ids)?.filter((s) => uuid.safeParse(s).success), kind: q.kind,
        }),
      };
    } finally { db.release(); }
  });

  // أوردرات العميل المفتوحة (بحث برقم الأوردر أو اسم العميل) لربط الحجز
  app.get('/order-search', async (req, reply) => {
    const { companyId } = req.user!;
    const q = req.query as Record<string, string>;
    reply.header('Cache-Control', 'no-store');
    const like = `%${(q.q ?? '').trim().replace(/[%_\\]/g, (m) => '\\' + m)}%`;
    const rows = (await getPool().query(
      `SELECT o.id,o.order_no,o.status,o.order_date,c.id AS customer_id,c.name AS customer_name
         FROM customer_orders o JOIN customers c ON c.id=o.customer_id
        WHERE o.company_id=$1 AND o.status NOT IN ('cancelled','completed','draft') AND ($2::uuid IS NULL OR o.customer_id=$2)
          AND ($3='%%' OR o.order_no ILIKE $3 OR c.name ILIKE $3)
        ORDER BY o.created_at DESC LIMIT 30`, [companyId, q.customerId && uuid.safeParse(q.customerId).success ? q.customerId : null, like])).rows;
    return { ok: true, data: rows.map((r) => ({ id: r.id, orderNo: r.order_no, status: r.status, orderDate: r.order_date, customerId: r.customer_id, customerName: r.customer_name })) };
  });

  app.get('/orders/:orderId/summary', async (req, reply) => {
    const { companyId } = req.user!;
    reply.header('Cache-Control', 'no-store');
    const db = await getPool().connect();
    try { return { ok: true, data: await getOrderReservationSummary(db, companyId, (req.params as { orderId: string }).orderId) }; }
    catch (e) { return handle(reply, e); } finally { db.release(); }
  });

  // من يحجز هذا التوب؟ (للبحث بالباركود/سجل الأتواب)
  app.get('/by-roll/:rollId', async (req, reply) => {
    const { companyId } = req.user!;
    const rollId = (req.params as { rollId: string }).rollId;
    if (!uuid.safeParse(rollId).success) return sendError(reply, 400, 'معرّف غير صالح', 'VALIDATION');
    const db = await getPool().connect();
    try { return { ok: true, data: await getRollReservationInfo(db, companyId, rollId) }; } finally { db.release(); }
  });

  app.get('/:id', async (req, reply) => {
    const { companyId } = req.user!;
    reply.header('Cache-Control', 'no-store');
    const db = await getPool().connect();
    try { return { ok: true, data: await getReservationDetail(db, companyId, (req.params as { id: string }).id, { events: userCan(req.user, 'inventory.reservations', 'review') }) }; }
    catch (e) { return handle(reply, e); } finally { db.release(); }
  });

  app.post('/', async (req, reply) => {
    const { companyId, sub } = req.user!;
    const body = reservationCreateSchema.safeParse(req.body);
    if (!body.success) return sendError(reply, 400, 'بيانات الحجز غير صالحة', 'VALIDATION');
    try {
      const out = await tx((c) => createReservation(c, companyId, sub, { ...body.data, allowOverOrder: body.data.allowOverOrder && canOverride(req) }));
      return reply.code(201).send({ ok: true, data: out });
    } catch (e) { return handle(reply, e); }
  });

  app.patch('/:id', async (req, reply) => {
    const { companyId, sub } = req.user!;
    const body = reservationUpdateSchema.safeParse(req.body);
    if (!body.success) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
    try { await tx((c) => updateReservation(c, companyId, sub, (req.params as { id: string }).id, body.data)); return { ok: true }; }
    catch (e) { return handle(reply, e); }
  });

  // إضافة/إزالة أتواب (صلاحية «تعديل»): الإضافة تحجز فوراً، والإزالة تحرّر المحدد فقط
  app.patch('/:id/rolls', async (req, reply) => {
    const { companyId, sub } = req.user!;
    const body = z.object({ add: z.array(uuid).max(500).default([]), remove: z.array(uuid).max(500).default([]), orderLineId: uuid.nullish(), allowOverOrder: z.boolean().default(false) }).strict().safeParse(req.body);
    if (!body.success || (!body.data.add.length && !body.data.remove.length)) return sendError(reply, 400, 'حدد أتواباً للإضافة أو الإزالة', 'VALIDATION');
    const id = (req.params as { id: string }).id;
    try {
      const out = await tx(async (c) => {
        if (body.data.remove.length) await removeRolls(c, companyId, sub, id, body.data.remove);
        return body.data.add.length ? addRolls(c, companyId, sub, id, body.data.add, { orderLineId: body.data.orderLineId, allowOverOrder: body.data.allowOverOrder && canOverride(req) }) : { overOrder: false };
      });
      return { ok: true, data: out };
    } catch (e) { return handle(reply, e); }
  });

  // ربط/تغيير/فك ارتباط الأوردر (orderId=null يفك)
  app.patch('/:id/order', async (req, reply) => {
    const { companyId, sub } = req.user!;
    const body = z.object({ orderId: uuid.nullable(), allowOverOrder: z.boolean().default(false) }).strict().safeParse(req.body);
    if (!body.success) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
    try { return { ok: true, data: await tx((c) => linkOrder(c, companyId, sub, (req.params as { id: string }).id, body.data.orderId, body.data.allowOverOrder && canOverride(req))) }; }
    catch (e) { return handle(reply, e); }
  });

  app.patch('/:id/expiry', async (req, reply) => {
    const { companyId, sub } = req.user!;
    const body = z.object({ expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().max(300).optional() }).strict().safeParse(req.body);
    if (!body.success) return sendError(reply, 400, 'تاريخ غير صالح', 'VALIDATION');
    try { await tx((c) => extendReservation(c, companyId, sub, (req.params as { id: string }).id, body.data.expiresOn, body.data.reason)); return { ok: true }; }
    catch (e) { return handle(reply, e); }
  });

  // إلغاء الحجز أو حذف المسودة (لا حذف فعلي: يُحفظ السجل) — صلاحية «حذف/إلغاء»
  app.post('/:id/cancel', async (req, reply) => {
    const { companyId, sub } = req.user!;
    const body = z.object({ reason: z.string().trim().min(1).max(300) }).strict().safeParse(req.body);
    if (!body.success) return sendError(reply, 400, 'سبب الإلغاء مطلوب', 'VALIDATION');
    try { return { ok: true, data: await tx((c) => cancelReservation(c, companyId, sub, (req.params as { id: string }).id, body.data.reason)) }; }
    catch (e) { return handle(reply, e); }
  });
};
