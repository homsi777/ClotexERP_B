import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { authenticateRequest, userCan } from '../middleware/auth.js';
import { sendError } from '../middleware/errorHandler.js';
import { getPool } from '../db/pool.js';
import { getGlTrialBalance } from '../services/glReportService.js';
import {
  importCustomerOpeningBalances,
  listOpeningBalances,
  postInventoryOpening,
  postOpeningBalance,
  voidOpeningBalance,
} from '../services/openingBalanceService.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const postBody = z.object({
  kind: z.enum(['CUSTOMER', 'SUPPLIER', 'CASHBOX', 'GL_ACCOUNT']),
  subjectId: z.string().uuid(),
  currencyCode: z.string().min(1).max(8).optional(),
  amount: z.coerce.number().positive(),
  side: z.enum(['DEBIT', 'CREDIT']),
  asOfDate: dateStr,
  notes: z.string().max(500).optional().nullable(),
  /** تصحيح: يُلغى هذا الرصيد (قيد عكسي) ثم يُدخل الجديد بنفس العملية */
  replaceId: z.string().uuid().optional(),
  replaceReason: z.string().max(300).optional(),
});

const inventoryBody = z.object({ warehouseId: z.string().uuid(), asOfDate: dateStr, notes: z.string().max(500).optional().nullable() });
const voidBody = z.object({ reason: z.string().min(1).max(300) });

function mapError(reply: Parameters<typeof sendError>[0], e: unknown) {
  const code = (e as { code?: string }).code;
  const msg = e instanceof Error ? e.message : 'خطأ';
  if (code === 'NOT_FOUND') return sendError(reply, 404, msg, 'NOT_FOUND');
  if (code === 'DUPLICATE') return sendError(reply, 409, msg, 'DUPLICATE');
  if (code === 'VALIDATION' || code === 'GL_UNBALANCED' || code === 'GL_CONFIG') return sendError(reply, 400, msg, 'VALIDATION');
  throw e;
}

/** التصحيح (إلغاء/استبدال) أقوى من الإدخال: مدير أو من مُنح «اعتماد» على القيود المحاسبية. */
function canCorrect(req: { user?: Parameters<typeof userCan>[0] }) {
  return req.user?.role === 'admin' || userCan(req.user, 'finance.ledger', 'approve');
}

export const openingBalanceRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', { preHandler: authenticateRequest }, async (req, reply) => {
    const q = req.query as { kind?: string; status?: string };
    const rows = await listOpeningBalances(getPool(), req.user!.companyId, { kind: q.kind, status: q.status });
    return reply.send({ ok: true, data: rows });
  });

  app.post('/', { preHandler: authenticateRequest }, async (req, reply) => {
    const parsed = postBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
    const d = parsed.data;
    if (d.replaceId && !canCorrect(req)) return sendError(reply, 403, 'تصحيح الرصيد الافتتاحي يحتاج صلاحية اعتماد القيود', 'FORBIDDEN');
    const { companyId, sub: userId } = req.user!;
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      if (d.replaceId) {
        await voidOpeningBalance(client, { companyId, userId, id: d.replaceId, reason: d.replaceReason?.trim() || 'تصحيح' });
      }
      const res = await postOpeningBalance(client, { companyId, userId, kind: d.kind, subjectId: d.subjectId, currencyCode: d.currencyCode, amount: d.amount, side: d.side, asOfDate: d.asOfDate, notes: d.notes });
      await client.query('COMMIT');
      return reply.status(201).send({ ok: true, data: res });
    } catch (e) {
      await client.query('ROLLBACK');
      return mapError(reply, e);
    } finally {
      client.release();
    }
  });

  /** استيراد أرصدة افتتاحية لزبائن من Excel (اسم + رصيد) بلا سندات أو حركات: معاينة dryRun ثم تنفيذ ذرّي. */
  const customersImportBody = z.object({
    currencyCode: z.string().min(1).max(8),
    asOfDate: dateStr,
    createMissing: z.boolean().default(true),
    dryRun: z.boolean().default(true),
    fileName: z.string().max(200).optional().nullable(),
    rows: z.array(z.object({ name: z.string().max(200), amount: z.coerce.number(), side: z.enum(['DEBIT', 'CREDIT']) })).min(1).max(5000),
  });
  app.post('/customers-import', { preHandler: authenticateRequest }, async (req, reply) => {
    const parsed = customersImportBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, 'بيانات الاستيراد غير صالحة', 'VALIDATION');
    const d = parsed.data;
    const { companyId, sub: userId } = req.user!;
    const canCreateCustomers = req.user?.role === 'admin' || userCan(req.user, 'customers', 'create');
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const res = await importCustomerOpeningBalances(client, { companyId, userId, canCreateCustomers, ...d });
      await client.query(d.dryRun ? 'ROLLBACK' : 'COMMIT');
      return reply.send({ ok: true, data: res });
    } catch (e) {
      await client.query('ROLLBACK');
      return mapError(reply, e);
    } finally {
      client.release();
    }
  });

  app.post('/suppliers-import', { preHandler: authenticateRequest }, async (req, reply) => {
    const parsed = customersImportBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, 'بيانات الاستيراد غير صالحة', 'VALIDATION');
    const d = parsed.data;
    const { companyId, sub: userId } = req.user!;
    const canCreateCustomers = req.user?.role === 'admin' || userCan(req.user, 'suppliers', 'create');
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const res = await importCustomerOpeningBalances(client, { companyId, userId, canCreateCustomers, partyKind: 'SUPPLIER', ...d });
      await client.query(d.dryRun ? 'ROLLBACK' : 'COMMIT');
      return reply.send({ ok: true, data: res });
    } catch (e) {
      await client.query('ROLLBACK');
      return mapError(reply, e);
    } finally {
      client.release();
    }
  });

  app.post('/inventory', { preHandler: authenticateRequest }, async (req, reply) => {
    const parsed = inventoryBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
    const { companyId, sub: userId } = req.user!;
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const res = await postInventoryOpening(client, { companyId, userId, ...parsed.data });
      await client.query('COMMIT');
      return reply.status(201).send({ ok: true, data: res });
    } catch (e) {
      await client.query('ROLLBACK');
      return mapError(reply, e);
    } finally {
      client.release();
    }
  });

  app.post('/:id/void', { preHandler: authenticateRequest }, async (req, reply) => {
    if (!canCorrect(req)) return sendError(reply, 403, 'إلغاء الرصيد الافتتاحي يحتاج صلاحية اعتماد القيود', 'FORBIDDEN');
    const parsed = voidBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, 'سبب الإلغاء مطلوب', 'VALIDATION');
    const { companyId, sub: userId } = req.user!;
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const res = await voidOpeningBalance(client, { companyId, userId, id: (req.params as { id: string }).id, reason: parsed.data.reason });
      await client.query('COMMIT');
      return reply.send({ ok: true, data: res });
    } catch (e) {
      await client.query('ROLLBACK');
      return mapError(reply, e);
    } finally {
      client.release();
    }
  });

  app.get('/trial-balance', { preHandler: authenticateRequest }, async (req, reply) => {
    const q = req.query as { fromDate?: string; toDate?: string };
    const ok = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const data = await getGlTrialBalance(req.user!.companyId, { fromDate: ok(q.fromDate), toDate: ok(q.toDate) });
    return reply.send({ ok: true, data });
  });
};
