import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { authenticateRequest } from '../middleware/auth.js';
import { sendError } from '../middleware/errorHandler.js';
import { ArabicErrors } from '../utils/arabicErrors.js';

export const DEFAULT_FABRIC_PATTERNS = ['سادة', 'مقلم', 'كارو', 'منقوش'] as const;

/** يزرع الأنماط الافتراضية لشركة جديدة عند أول استخدام (idempotent). الشركات القائمة زُرعت بالترحيل 225. */
export async function ensureDefaultFabricPatterns(db: { query: (sql: string, p?: unknown[]) => Promise<{ rows: Array<{ n: string }> }> }, companyId: string): Promise<void> {
  const c = await db.query('SELECT COUNT(*)::text AS n FROM fabric_patterns WHERE company_id=$1', [companyId]);
  if (Number(c.rows[0]?.n ?? '0') > 0) return;
  let ord = 10;
  for (const name of DEFAULT_FABRIC_PATTERNS) {
    await db.query('INSERT INTO fabric_patterns(company_id, name, sort_order) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [companyId, name, ord]);
    ord += 10;
  }
}

const body = z.object({
  name: z.string().trim().min(1, 'اسم النمط مطلوب').max(60),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
});

/** إدارة قائمة أنماط القماش (داخلية): إضافة وإعادة تسمية وتعطيل — بلا حذف حتى لا يفقد أي كود نمطه. */
export const fabricPatternRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId } = req.user!;
    const all = (req.query as { all?: string }).all === '1';
    const pool = getPool();
    await ensureDefaultFabricPatterns(pool as never, companyId);
    const r = await pool.query(
      `SELECT p.id, p.name, p.sort_order, p.is_active,
              (SELECT COUNT(*)::int FROM fabric_items fi WHERE fi.pattern_id = p.id) AS items
         FROM fabric_patterns p WHERE p.company_id=$1 ${all ? '' : 'AND p.is_active = true'} ORDER BY p.sort_order, p.name`,
      [companyId]);
    return reply.send({ ok: true, data: r.rows });
  });

  app.post('/', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId, sub: userId } = req.user!;
    const parsed = body.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, parsed.error.issues[0]?.message || ArabicErrors.validation, 'VALIDATION');
    const pool = getPool();
    const dup = await pool.query('SELECT 1 FROM fabric_patterns WHERE company_id=$1 AND lower(btrim(name))=lower(btrim($2))', [companyId, parsed.data.name]);
    if (dup.rows.length) return sendError(reply, 409, 'يوجد نمط بنفس الاسم', 'DUPLICATE');
    const r = await pool.query(
      `INSERT INTO fabric_patterns(company_id,name,sort_order) VALUES ($1,$2,$3) RETURNING id,name,sort_order,is_active`,
      [companyId, parsed.data.name, parsed.data.sortOrder ?? 100]);
    await pool.query(`INSERT INTO audit_logs(company_id,user_id,action,entity_type,entity_id,details) VALUES($1,$2,'FABRIC_PATTERN_CREATED','fabric_pattern',$3,$4::jsonb)`,
      [companyId, userId, r.rows[0].id, JSON.stringify({ name: parsed.data.name })]);
    return reply.status(201).send({ ok: true, data: r.rows[0] });
  });

  app.put('/:id', { preHandler: authenticateRequest }, async (req, reply) => {
    const { companyId, sub: userId } = req.user!;
    const { id } = req.params as { id: string };
    const parsed = body.partial().safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, parsed.error.issues[0]?.message || ArabicErrors.validation, 'VALIDATION');
    const pool = getPool();
    if (parsed.data.name) {
      const dup = await pool.query('SELECT 1 FROM fabric_patterns WHERE company_id=$1 AND id<>$3 AND lower(btrim(name))=lower(btrim($2))', [companyId, parsed.data.name, id]);
      if (dup.rows.length) return sendError(reply, 409, 'يوجد نمط بنفس الاسم', 'DUPLICATE');
    }
    const r = await pool.query(
      `UPDATE fabric_patterns SET name=COALESCE($3::text,name), sort_order=COALESCE($4::int,sort_order), is_active=COALESCE($5::boolean,is_active), updated_at=now()
        WHERE id=$1 AND company_id=$2 RETURNING id,name,sort_order,is_active`,
      [id, companyId, parsed.data.name ?? null, parsed.data.sortOrder ?? null, parsed.data.isActive ?? null]);
    if (!r.rows.length) return sendError(reply, 404, 'النمط غير موجود', 'NOT_FOUND');
    await pool.query(`INSERT INTO audit_logs(company_id,user_id,action,entity_type,entity_id,details) VALUES($1,$2,'FABRIC_PATTERN_UPDATED','fabric_pattern',$3,$4::jsonb)`,
      [companyId, userId, id, JSON.stringify(parsed.data)]);
    return reply.send({ ok: true, data: r.rows[0] });
  });
};
