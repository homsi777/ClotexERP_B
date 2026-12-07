/**
 * عمليات تصحيح تصنيف الأتواب: «إعادة ربط» فقط (item_id / color_id / variant_id).
 * لا تُمس: الباركود، المعرّف، الكميات، التكلفة، المستودع، الحالة، الحجوزات، الحركات، القيود.
 * كل عملية: ضمن شركة واحدة، معاملة ذرية، idempotent بمفتاح الطلب، مسجَّلة وقابلة للتراجع الآمن.
 */
import type { PoolClient } from 'pg';
import { getPool } from '../db/pool.js';

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

export interface RelinkInput {
  companyId: string;
  userId: string | null;
  rollIds: string[];
  targetItemId: string;
  targetColorId: string;
  reason: string;
  requestKey: string;
  opType?: string;
}

export interface RelinkPreview {
  rolls: number;
  meters: number;
  kg: number;
  skipped: Array<{ rollId: string; reason: string }>;
  warehouses: string[];
  items: Array<{ itemId: string; rolls: number }>;
  alreadyCorrect: number;
}

const err = (message: string, code = 'VALIDATION') => Object.assign(new Error(message), { code });

async function loadTarget(db: Db, companyId: string, itemId: string, colorId: string) {
  const r = await db.query(
    `SELECT fi.id AS item_id, fc.id AS color_id
       FROM fabric_items fi, fabric_colors fc
      WHERE fi.id=$1 AND fi.company_id=$2
        AND fc.id=$3 AND (fc.company_id=$2 OR fc.company_id IS NULL)`,
    [itemId, companyId, colorId],
  );
  if (!r.rows.length) throw err('الخامة أو اللون الهدف غير موجود ضمن هذه الشركة', 'NOT_FOUND');
}

export async function previewRelink(db: Db, input: Pick<RelinkInput, 'companyId' | 'rollIds' | 'targetItemId' | 'targetColorId'>): Promise<RelinkPreview> {
  await loadTarget(db, input.companyId, input.targetItemId, input.targetColorId);
  const ids = [...new Set(input.rollIds)];
  const r = await db.query(
    `SELECT id, item_id, color_id, length_m, actual_weight_kg, warehouse_id
       FROM fabric_rolls WHERE company_id=$1 AND id = ANY($2::uuid[])`,
    [input.companyId, ids],
  );
  const found = new Map<string, any>(r.rows.map((x) => [x.id, x]));
  const skipped = ids.filter((i) => !found.has(i)).map((rollId) => ({ rollId, reason: 'توب غير موجود ضمن الشركة' }));
  let meters = 0, kg = 0, already = 0;
  const wh = new Set<string>();
  const items = new Map<string, number>();
  for (const x of r.rows) {
    if (x.item_id === input.targetItemId && x.color_id === input.targetColorId) { already += 1; continue; }
    meters += Number(x.length_m) || 0;
    kg += Number(x.actual_weight_kg) || 0;
    if (x.warehouse_id) wh.add(String(x.warehouse_id));
    items.set(x.item_id, (items.get(x.item_id) || 0) + 1);
  }
  return {
    rolls: r.rows.length - already, meters, kg, skipped, warehouses: [...wh],
    items: [...items].map(([itemId, rolls]) => ({ itemId, rolls })), alreadyCorrect: already,
  };
}

async function ensureVariant(db: Db, companyId: string, itemId: string, colorId: string): Promise<string> {
  const ex = await db.query(
    `SELECT id FROM fabric_item_variants WHERE company_id=$1 AND item_id=$2 AND color_id=$3 ORDER BY created_at LIMIT 1`,
    [companyId, itemId, colorId],
  );
  if (ex.rows.length) return ex.rows[0].id;
  const info = await db.query(
    `SELECT fi.internal_code, fc.color_code FROM fabric_items fi, fabric_colors fc WHERE fi.id=$1 AND fc.id=$2`,
    [itemId, colorId],
  );
  const base = `${info.rows[0].internal_code}-${String(info.rows[0].color_code || colorId.slice(0, 6)).toUpperCase()}`.trim();
  for (let a = 0; a < 20; a += 1) {
    const code = a ? `${base}-${a + 1}` : base;
    await db.query('SAVEPOINT tax_variant');
    try {
      const ins = await db.query(
        `INSERT INTO fabric_item_variants(company_id,item_id,color_id,variant_code) VALUES ($1,$2,$3,$4) RETURNING id`,
        [companyId, itemId, colorId, code],
      );
      await db.query('RELEASE SAVEPOINT tax_variant');
      return ins.rows[0].id;
    } catch (e) {
      await db.query('ROLLBACK TO SAVEPOINT tax_variant');
      await db.query('RELEASE SAVEPOINT tax_variant');
      if ((e as { code?: string }).code !== '23505') throw e;
    }
  }
  throw err('تعذّر توليد كود فاريانت فريد');
}

/** تنفيذ إعادة الربط داخل معاملة يملكها المستدعي (أو يفتحها withTx). */
export async function applyRelink(client: Db, input: RelinkInput) {
  if (!input.reason?.trim()) throw err('سبب العملية مطلوب');
  if (!input.requestKey?.trim()) throw err('مفتاح الطلب مطلوب');
  const dup = await client.query(
    `SELECT id, summary FROM taxonomy_operations WHERE company_id=$1 AND request_key=$2`,
    [input.companyId, input.requestKey],
  );
  if (dup.rows.length) return { operationId: dup.rows[0].id as string, duplicate: true, summary: dup.rows[0].summary };

  await loadTarget(client, input.companyId, input.targetItemId, input.targetColorId);
  const ids = [...new Set(input.rollIds)];
  const rolls = await client.query(
    `SELECT id, barcode, item_id, color_id, variant_id, length_m, actual_weight_kg
       FROM fabric_rolls WHERE company_id=$1 AND id = ANY($2::uuid[]) FOR UPDATE`,
    [input.companyId, ids],
  );
  if (rolls.rows.length !== ids.length) throw err('بعض الأتواب غير موجودة ضمن هذه الشركة', 'NOT_FOUND');
  const todo = rolls.rows.filter((x) => !(x.item_id === input.targetItemId && x.color_id === input.targetColorId));

  const op = await client.query(
    `INSERT INTO taxonomy_operations(company_id,op_type,request_key,reason,user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [input.companyId, input.opType || 'RELINK', input.requestKey, input.reason.trim(), input.userId],
  );
  const opId = op.rows[0].id as string;
  const variantId = todo.length ? await ensureVariant(client, input.companyId, input.targetItemId, input.targetColorId) : null;
  let meters = 0, kg = 0;
  for (const x of todo) {
    await client.query(
      `INSERT INTO taxonomy_operation_rolls(operation_id,roll_id,barcode,before_item_id,before_color_id,before_variant_id,after_item_id,after_color_id,after_variant_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [opId, x.id, x.barcode, x.item_id, x.color_id, x.variant_id, input.targetItemId, input.targetColorId, variantId],
    );
    await client.query(
      `UPDATE fabric_rolls SET item_id=$1, color_id=$2, variant_id=$3 WHERE id=$4 AND company_id=$5`,
      [input.targetItemId, input.targetColorId, variantId, x.id, input.companyId],
    );
    meters += Number(x.length_m) || 0;
    kg += Number(x.actual_weight_kg) || 0;
  }
  const summary = { rolls: todo.length, alreadyCorrect: rolls.rows.length - todo.length, meters, kg,
    targetItemId: input.targetItemId, targetColorId: input.targetColorId };
  await client.query(`UPDATE taxonomy_operations SET summary=$2::jsonb WHERE id=$1`, [opId, JSON.stringify(summary)]);
  return { operationId: opId, duplicate: false, summary };
}

/** تراجع آمن: يُرفض إن تغيّر ربط أي توب بعد العملية (عملية لاحقة أو تعديل يدوي). */
export async function undoOperation(client: Db, companyId: string, operationId: string, userId: string | null) {
  const op = await client.query(
    `SELECT id, status FROM taxonomy_operations WHERE id=$1 AND company_id=$2 FOR UPDATE`, [operationId, companyId]);
  if (!op.rows.length) throw err('العملية غير موجودة', 'NOT_FOUND');
  if (op.rows[0].status === 'UNDONE') throw err('العملية متراجَع عنها مسبقاً');
  const rows = await client.query(
    `SELECT o.roll_id, o.before_item_id, o.before_color_id, o.before_variant_id,
            o.after_item_id, o.after_color_id, o.after_variant_id,
            r.item_id, r.color_id, r.variant_id
       FROM taxonomy_operation_rolls o LEFT JOIN fabric_rolls r ON r.id=o.roll_id AND r.company_id=$2
      WHERE o.operation_id=$1 FOR UPDATE OF o`, [operationId, companyId]);
  const conflicts = rows.rows.filter((x) => x.item_id !== x.after_item_id || x.color_id !== x.after_color_id || x.variant_id !== x.after_variant_id);
  if (conflicts.length) {
    throw Object.assign(err(`لا يمكن التراجع: ${conflicts.length} توب تغيّر تصنيفه بعد العملية`, 'CONFLICT'), { conflicts: conflicts.map((c) => c.roll_id) });
  }
  for (const x of rows.rows) {
    await client.query(
      `UPDATE fabric_rolls SET item_id=$1,color_id=$2,variant_id=$3 WHERE id=$4 AND company_id=$5`,
      [x.before_item_id, x.before_color_id, x.before_variant_id, x.roll_id, companyId]);
  }
  await client.query(`UPDATE taxonomy_operations SET status='UNDONE', undone_at=now(), undone_by=$2 WHERE id=$1`, [operationId, userId]);
  return { operationId, rolls: rows.rows.length };
}

export async function listOperations(db: Db, companyId: string, limit = 100) {
  const r = await db.query(
    `SELECT id, op_type, status, reason, user_id, summary, created_at, undone_at
       FROM taxonomy_operations WHERE company_id=$1 ORDER BY created_at DESC LIMIT $2`, [companyId, limit]);
  return r.rows;
}

export async function withTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await getPool().connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
