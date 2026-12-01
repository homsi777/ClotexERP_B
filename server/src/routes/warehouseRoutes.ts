import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { authenticateRequest } from '../middleware/auth.js';
import { ArabicErrors } from '../utils/arabicErrors.js';
import { sendError } from '../middleware/errorHandler.js';
import { warehouseAllowed } from '../services/warehouseAccess.js';

const warehouseBody = z.object({
  code: z.string().min(1, 'الكود مطلوب'),
  name: z.string().min(1, 'الاسم مطلوب'),
  type: z.string().default('MAIN'),
  address: z.string().optional().default(''),
  fabricStage: z.enum(['RAW', 'FINISHED']).nullable().optional(),
});

const locationBody = z.object({
  code: z.string().min(1, 'الكود مطلوب'),
  name: z.string().min(1, 'الاسم مطلوب'),
});

/** جداول تُعدّ «إعدادات» تُحذف مع المستودع الفارغ (لا تاريخ فيها)، وما سواها يمنع الحذف إن وُجد مرجع. */
const CONFIG_TABLES = new Set(['user_warehouses', 'warehouse_locations']);
const TABLE_LABEL: Record<string, string> = {
  fabric_rolls: 'أتواب', inventory_movements: 'حركات مخزون', inventory_transfers: 'مناقلات', sales_invoices: 'فواتير بيع',
  purchase_invoices: 'فواتير شراء', return_invoices: 'مرتجعات', stocktake_sessions: 'جلسات جرد', roll_cut_log: 'قص أتواب',
  intake_operations: 'عمليات إدخال', inventory_waste: 'إهلاكات', warehouse_zones: 'عنابر',
};

/**
 * استخدام المستودع: يعدّ كل المراجع إليه عبر المفاتيح الأجنبية بالكتالوج (فلا يفوتنا جدول جديد). المستودع «فارغ» إن لم
 * يرجع إليه أي سجل تاريخي (أتواب/حركات/مناقلات/فواتير…). الحذف يُسمح به لهذا فقط، وإلا يُخفى بلا حذف أي بيانات.
 */
async function warehouseUsage(db: { query: (sql: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> }, id: string) {
  const fks = await db.query(
    `SELECT con.conrelid::regclass::text AS tbl, att.attname AS col
       FROM pg_constraint con JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
      WHERE con.contype = 'f' AND con.confrelid = 'warehouses'::regclass AND array_length(con.conkey, 1) = 1`);
  const refs: Array<{ table: string; label: string; count: number }> = [];
  for (const f of fks.rows as Array<{ tbl: string; col: string }>) {
    const bare = f.tbl.replace(/^.*\./, '').replace(/"/g, '');
    if (CONFIG_TABLES.has(bare)) continue;
    const col = f.col.replace(/"/g, '""');
    const r = await db.query(`SELECT count(*)::int AS n FROM ${f.tbl} WHERE "${col}" = $1`, [id]);
    const n = Number(r.rows[0]?.n ?? 0);
    if (n > 0) refs.push({ table: bare, label: TABLE_LABEL[bare] ?? bare, count: n });
  }
  const total = refs.reduce((s, x) => s + x.count, 0);
  return { refs, total, canDelete: total === 0 };
}

export const warehouseRoutes: FastifyPluginAsync = async (app) => {
  app.get('/:id/usage', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const { id } = req.params as { id: string };
    const pool = getPool();
    const wh = await pool.query('SELECT id FROM warehouses WHERE id=$1 AND company_id=$2', [id, companyId]);
    if (!wh.rows.length || !warehouseAllowed(req.user!.warehouseIds, id)) return sendError(reply, 404, 'المستودع غير موجود', 'NOT_FOUND');
    return reply.send({ ok: true, data: await warehouseUsage(pool as never, id) });
  });

  /** حذف نهائي للمستودع الفارغ فقط؛ لمن له بضائع/حركات يُرفض (409) مع تفاصيل، والإخفاء عبر toggle-status. */
  app.delete('/:id', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId, sub: userId } = req.user!;
    const { id } = req.params as { id: string };
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const wh = await client.query('SELECT id, code, name FROM warehouses WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, companyId]);
      if (!wh.rows.length || !warehouseAllowed(req.user!.warehouseIds, id)) { await client.query('ROLLBACK'); return sendError(reply, 404, 'المستودع غير موجود', 'NOT_FOUND'); }
      const usage = await warehouseUsage(client as never, id);
      if (!usage.canDelete) {
        await client.query('ROLLBACK');
        return reply.status(409).send({ ok: false, code: 'HAS_HISTORY', message: 'المستودع له بضائع أو حركات ولا يمكن حذفه — يُخفى بدلاً من ذلك', usage });
      }
      await client.query('DELETE FROM user_warehouses WHERE warehouse_id=$1', [id]);
      await client.query('DELETE FROM warehouse_locations WHERE warehouse_id=$1', [id]);
      await client.query('DELETE FROM warehouses WHERE id=$1 AND company_id=$2', [id, companyId]);
      await client.query(`INSERT INTO audit_logs(company_id,user_id,action,entity_type,entity_id,details) VALUES($1,$2,'WAREHOUSE_DELETED','warehouse',$3,$4::jsonb)`,
        [companyId, userId, id, JSON.stringify({ code: wh.rows[0].code, name: wh.rows[0].name })]);
      await client.query('COMMIT');
      return reply.send({ ok: true, data: { id, deleted: true } });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      if ((e as { code?: string }).code === '23503') return reply.status(409).send({ ok: false, code: 'HAS_HISTORY', message: 'المستودع مرتبط ببيانات ولا يمكن حذفه — يُخفى بدلاً من ذلك' });
      throw e;
    } finally {
      client.release();
    }
  });

  // ===== Warehouses =====
  app.get('/', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const q = req.query as Record<string, string>;
    const search = q.search?.trim() || '';
    const status = q.status;
    const pool = getPool();

    const conditions: string[] = ['company_id=$1'];
    const params: unknown[] = [companyId];
    let p = 2;
    if (search) { conditions.push(`(name ILIKE $${p} OR code ILIKE $${p})`); params.push(`%${search}%`); p++; }
    if (req.user!.warehouseIds) { conditions.push(`id = ANY($${p}::uuid[])`); params.push(req.user!.warehouseIds); p++; }
    if (status === 'active') conditions.push('is_active=true');
    else if (status === 'inactive') conditions.push('is_active=false');

    const where = conditions.join(' AND ');
    const rows = await pool.query(
      `SELECT id,code,name,type,address,fabric_stage,is_active,created_at,updated_at
       FROM warehouses WHERE ${where} ORDER BY name ASC`,
      params,
    );
    return reply.send({ ok: true, data: rows.rows });
  });

  app.get('/:id', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const { id } = req.params as { id: string };
    const pool = getPool();
    const row = await pool.query(
      `SELECT id,code,name,type,address,fabric_stage,is_active,created_at,updated_at
       FROM warehouses WHERE id=$1 AND company_id=$2`,
      [id, companyId],
    );
    if (!row.rows.length || !warehouseAllowed(req.user!.warehouseIds, id)) return sendError(reply, 404, 'المستودع غير موجود', 'NOT_FOUND');
    return reply.send({ ok: true, data: row.rows[0] });
  });

  app.post('/', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const parsed = warehouseBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, ArabicErrors.validation, 'VALIDATION');
    const d = parsed.data;
    const pool = getPool();
    try {
      const row = await pool.query(
        `INSERT INTO warehouses(company_id,code,name,type,address,fabric_stage)
         VALUES($1,$2,$3,$4,$5,$6)
         RETURNING id,code,name,type,address,fabric_stage,is_active,created_at`,
        [companyId, d.code.toUpperCase(), d.name, d.type.toUpperCase(), d.address, d.fabricStage ?? null],
      );
      return reply.status(201).send({ ok: true, data: row.rows[0] });
    } catch (e: unknown) {
      if ((e as { code?: string }).code === '23505')
        return sendError(reply, 409, 'كود المستودع مستخدم مسبقاً', 'DUPLICATE');
      throw e;
    }
  });

  app.put('/:id', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const { id } = req.params as { id: string };
    const parsed = warehouseBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, ArabicErrors.validation, 'VALIDATION');
    const d = parsed.data;
    const pool = getPool();
    try {
      const row = await pool.query(
        `UPDATE warehouses SET name=$3,type=$4,address=$5,fabric_stage=$6,updated_at=now()
         WHERE id=$1 AND company_id=$2
         RETURNING id,code,name,type,address,fabric_stage,is_active,updated_at`,
        [id, companyId, d.name, d.type.toUpperCase(), d.address, d.fabricStage ?? null],
      );
      if (!row.rows.length) return sendError(reply, 404, 'المستودع غير موجود', 'NOT_FOUND');
      return reply.send({ ok: true, data: row.rows[0] });
    } catch (e: unknown) {
      if ((e as { code?: string }).code === '23505')
        return sendError(reply, 409, 'كود المستودع مستخدم مسبقاً', 'DUPLICATE');
      throw e;
    }
  });

  app.patch('/:id/toggle-status', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const { id } = req.params as { id: string };
    const pool = getPool();
    const row = await pool.query(
      `UPDATE warehouses SET is_active=NOT is_active,updated_at=now()
       WHERE id=$1 AND company_id=$2 RETURNING id,code,is_active`,
      [id, companyId],
    );
    if (!row.rows.length) return sendError(reply, 404, 'المستودع غير موجود', 'NOT_FOUND');
    return reply.send({ ok: true, data: row.rows[0] });
  });

  // ===== Warehouse Locations =====
  app.get('/:warehouseId/locations', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const { warehouseId } = req.params as { warehouseId: string };
    const pool = getPool();
    const rows = await pool.query(
      `SELECT id,code,name,warehouse_id,is_active,created_at
       FROM warehouse_locations WHERE warehouse_id=$1 AND company_id=$2 ORDER BY code ASC`,
      [warehouseId, companyId],
    );
    return reply.send({ ok: true, data: rows.rows });
  });

  app.post('/:warehouseId/locations', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const { warehouseId } = req.params as { warehouseId: string };
    const parsed = locationBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, ArabicErrors.validation, 'VALIDATION');
    const pool = getPool();
    const whCheck = await pool.query(
      'SELECT id FROM warehouses WHERE id=$1 AND company_id=$2',
      [warehouseId, companyId],
    );
    if (!whCheck.rows.length) return sendError(reply, 404, 'المستودع غير موجود', 'NOT_FOUND');
    try {
      const row = await pool.query(
        `INSERT INTO warehouse_locations(company_id,warehouse_id,code,name)
         VALUES($1,$2,$3,$4) RETURNING id,code,name,warehouse_id,is_active,created_at`,
        [companyId, warehouseId, parsed.data.code, parsed.data.name],
      );
      return reply.status(201).send({ ok: true, data: row.rows[0] });
    } catch (e: unknown) {
      if ((e as { code?: string }).code === '23505')
        return sendError(reply, 409, 'كود الموقع مستخدم مسبقاً في هذا المستودع', 'DUPLICATE');
      throw e;
    }
  });
};

export const warehouseLocationRoutes: FastifyPluginAsync = async (app) => {
  app.put('/:id', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const { id } = req.params as { id: string };
    const parsed = locationBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, ArabicErrors.validation, 'VALIDATION');
    const pool = getPool();
    const row = await pool.query(
      `UPDATE warehouse_locations SET name=$3,updated_at=now()
       WHERE id=$1 AND company_id=$2 RETURNING id,code,name,is_active`,
      [id, companyId, parsed.data.name],
    );
    if (!row.rows.length) return sendError(reply, 404, 'الموقع غير موجود', 'NOT_FOUND');
    return reply.send({ ok: true, data: row.rows[0] });
  });

  app.patch('/:id/toggle-status', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const { id } = req.params as { id: string };
    const pool = getPool();
    const row = await pool.query(
      `UPDATE warehouse_locations SET is_active=NOT is_active,updated_at=now()
       WHERE id=$1 AND company_id=$2 RETURNING id,is_active`,
      [id, companyId],
    );
    if (!row.rows.length) return sendError(reply, 404, 'الموقع غير موجود', 'NOT_FOUND');
    return reply.send({ ok: true, data: row.rows[0] });
  });
};
