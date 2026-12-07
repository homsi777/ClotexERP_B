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
  /** null/غائب = إبقاء لون كل توب كما هو (دمج خامات) */
  targetColorId?: string | null;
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

async function loadTarget(db: Db, companyId: string, itemId: string, colorId: string | null | undefined) {
  if (!colorId) {
    const i = await db.query('SELECT 1 FROM fabric_items WHERE id=$1 AND company_id=$2', [itemId, companyId]);
    if (!i.rows.length) throw err('الخامة الهدف غير موجودة ضمن هذه الشركة', 'NOT_FOUND');
    return;
  }
  const r = await db.query(
    `SELECT fi.id AS item_id, fc.id AS color_id
       FROM fabric_items fi, fabric_colors fc
      WHERE fi.id=$1 AND fi.company_id=$2
        AND fc.id=$3 AND (fc.company_id=$2 OR fc.company_id IS NULL)`,
    [itemId, companyId, colorId],
  );
  if (!r.rows.length) throw err('الخامة أو اللون الهدف غير موجود ضمن هذه الشركة', 'NOT_FOUND');
}

export async function previewRelink(db: Db, input: Pick<RelinkInput, 'companyId' | 'rollIds' | 'targetItemId'> & { targetColorId?: string | null }): Promise<RelinkPreview> {
  await loadTarget(db, input.companyId, input.targetItemId, input.targetColorId);
  const ids = [...new Set(input.rollIds)];
  const r = await db.query(
    `SELECT id, item_id, color_id, length_m, entry_basis, warehouse_id
       FROM fabric_rolls WHERE company_id=$1 AND id = ANY($2::uuid[])`,
    [input.companyId, ids],
  );
  const found = new Map<string, any>(r.rows.map((x) => [x.id, x]));
  const skipped = ids.filter((i) => !found.has(i)).map((rollId) => ({ rollId, reason: 'توب غير موجود ضمن الشركة' }));
  let meters = 0, kg = 0, already = 0;
  const wh = new Set<string>();
  const items = new Map<string, number>();
  for (const x of r.rows) {
    if (x.item_id === input.targetItemId && (!input.targetColorId || x.color_id === input.targetColorId)) { already += 1; continue; }
    if (x.entry_basis === 'WEIGHT') kg += Number(x.length_m) || 0; else meters += Number(x.length_m) || 0;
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
  await client.query("SELECT set_config('app.taxonomy_bulk','on',true)");
  const ids = [...new Set(input.rollIds)];
  const rolls = await client.query(
    `SELECT id, barcode, item_id, color_id, variant_id, length_m, entry_basis
       FROM fabric_rolls WHERE company_id=$1 AND id = ANY($2::uuid[]) FOR UPDATE`,
    [input.companyId, ids],
  );
  if (rolls.rows.length !== ids.length) throw err('بعض الأتواب غير موجودة ضمن هذه الشركة', 'NOT_FOUND');
  const todo = rolls.rows.filter((x) => !(x.item_id === input.targetItemId && (!input.targetColorId || x.color_id === input.targetColorId)));

  const op = await client.query(
    `INSERT INTO taxonomy_operations(company_id,op_type,request_key,reason,user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [input.companyId, input.opType || 'RELINK', input.requestKey, input.reason.trim(), input.userId],
  );
  const opId = op.rows[0].id as string;
  const variantCache = new Map<string, string | null>();
  let meters = 0, kg = 0;
  for (const x of todo) {
    const colorId: string | null = input.targetColorId || x.color_id;
    const vk = String(colorId);
    if (!variantCache.has(vk)) variantCache.set(vk, colorId ? await ensureVariant(client, input.companyId, input.targetItemId, colorId) : null);
    const variantId = variantCache.get(vk) ?? null;
    await client.query(
      `INSERT INTO taxonomy_operation_rolls(operation_id,roll_id,barcode,before_item_id,before_color_id,before_variant_id,after_item_id,after_color_id,after_variant_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [opId, x.id, x.barcode, x.item_id, x.color_id, x.variant_id, input.targetItemId, colorId, variantId],
    );
    await client.query(
      `UPDATE fabric_rolls SET item_id=$1, color_id=$2, variant_id=$3 WHERE id=$4 AND company_id=$5`,
      [input.targetItemId, colorId, variantId, x.id, input.companyId],
    );
    if (x.entry_basis === 'WEIGHT') kg += Number(x.length_m) || 0; else meters += Number(x.length_m) || 0;
  }
  const summary = { rolls: todo.length, alreadyCorrect: rolls.rows.length - todo.length, meters, kg,
    targetItemId: input.targetItemId, targetColorId: input.targetColorId ?? null };
  await client.query(`UPDATE taxonomy_operations SET summary=$2::jsonb WHERE id=$1`, [opId, JSON.stringify(summary)]);
  return { operationId: opId, duplicate: false, summary };
}

/** تراجع آمن: يُرفض إن تغيّر ربط أي توب بعد العملية (عملية لاحقة أو تعديل يدوي). */
export async function undoOperation(client: Db, companyId: string, operationId: string, userId: string | null) {
  const op = await client.query(
    `SELECT id, status FROM taxonomy_operations WHERE id=$1 AND company_id=$2 FOR UPDATE`, [operationId, companyId]);
  if (!op.rows.length) throw err('العملية غير موجودة', 'NOT_FOUND');
  if (op.rows[0].status === 'UNDONE') throw err('العملية متراجَع عنها مسبقاً');
  await client.query("SELECT set_config('app.taxonomy_bulk','on',true)");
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
  const changes = await client.query(
    `SELECT entity_type, entity_id, before_data, after_data FROM taxonomy_operation_changes WHERE operation_id=$1 ORDER BY id DESC`, [operationId]);
  for (const c of changes.rows) {
    const cur = await readDefinition(client, companyId, c.entity_type, c.entity_id);
    if (!cur || !sameFields(cur, c.after_data)) {
      throw Object.assign(err('لا يمكن التراجع: تعريف تغيّر بعد العملية', 'CONFLICT'), { conflicts: [c.entity_id] });
    }
  }
  for (const c of changes.rows) await writeDefinition(client, companyId, c.entity_type, c.entity_id, c.before_data);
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

// ───────── تعريفات الخامات/الألوان: تعديل، دمج، تعطيل (مع لقطة قبل/بعد) ─────────
type Entity = 'item' | 'color';
const FIELDS: Record<Entity, string[]> = {
  item: ['name', 'supplier_code', 'is_active', 'category_id'],
  color: ['name_ar', 'name_tr', 'color_code', 'supplier_color_code', 'is_active'],
};
const TABLE: Record<Entity, string> = { item: 'fabric_items', color: 'fabric_colors' };

function sameFields(a: Record<string, unknown>, b: Record<string, unknown>) {
  return Object.keys(b).every((k) => (a[k] ?? null) === (b[k] ?? null));
}

async function readDefinition(db: Db, companyId: string, e: Entity, id: string) {
  const scope = e === 'item' ? 'company_id=$2' : '(company_id=$2 OR company_id IS NULL)';
  const r = await db.query(`SELECT ${FIELDS[e].join(',')} FROM ${TABLE[e]} WHERE id=$1 AND ${scope}`, [id, companyId]);
  return (r.rows[0] as Record<string, unknown> | undefined) ?? null;
}

async function writeDefinition(db: Db, companyId: string, e: Entity, id: string, data: Record<string, unknown>) {
  const keys = FIELDS[e].filter((k) => k in data);
  if (!keys.length) return;
  const scope = e === 'item' ? 'company_id=$2' : '(company_id=$2 OR company_id IS NULL)';
  await db.query(
    `UPDATE ${TABLE[e]} SET ${keys.map((k, i) => `${k}=$${i + 3}`).join(',')} WHERE id=$1 AND ${scope}`,
    [id, companyId, ...keys.map((k) => data[k] ?? null)]);
}

const norm = (v: unknown) => String(v ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export interface DefinitionEdit {
  companyId: string; userId: string | null; entity: Entity; id: string;
  patch: Record<string, unknown>; reason: string; requestKey: string;
}

/** اكتشاف تكرار بعد التعديل: خامة بنفس الاسم+الكود التجاري، أو لون بنفس الاسم+الكود داخل الشركة. */
async function findDuplicate(db: Db, companyId: string, e: Entity, id: string, next: Record<string, unknown>) {
  if (e === 'item') {
    const r = await db.query(`SELECT id,name,supplier_code FROM fabric_items WHERE company_id=$1 AND id<>$2`, [companyId, id]);
    return r.rows.find((x) => norm(x.name) === norm(next.name) && norm(x.supplier_code) === norm(next.supplier_code)) ?? null;
  }
  const r = await db.query(`SELECT id,name_ar,name_tr,color_code FROM fabric_colors WHERE (company_id=$1 OR company_id IS NULL) AND id<>$2`, [companyId, id]);
  return r.rows.find((x) => norm(x.color_code) === norm(next.color_code)
    && (norm(x.name_ar) === norm(next.name_ar) || (norm(next.name_tr) && norm(x.name_tr) === norm(next.name_tr)))) ?? null;
}

async function logOperation(client: Db, companyId: string, opType: string, requestKey: string, reason: string, userId: string | null) {
  const op = await client.query(
    `INSERT INTO taxonomy_operations(company_id,op_type,request_key,reason,user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [companyId, opType, requestKey, reason.trim(), userId]);
  return op.rows[0].id as string;
}

async function logChange(client: Db, opId: string, e: Entity, id: string, before: unknown, after: unknown) {
  await client.query(
    `INSERT INTO taxonomy_operation_changes(operation_id,entity_type,entity_id,before_data,after_data) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb)`,
    [opId, e, id, JSON.stringify(before), JSON.stringify(after)]);
}

async function priorOperation(client: Db, companyId: string, requestKey: string) {
  const d = await client.query(`SELECT id, summary FROM taxonomy_operations WHERE company_id=$1 AND request_key=$2`, [companyId, requestKey]);
  return d.rows[0] ? { operationId: d.rows[0].id as string, duplicate: true, summary: d.rows[0].summary } : null;
}

export async function editDefinition(client: Db, input: DefinitionEdit) {
  if (!input.reason?.trim()) throw err('سبب العملية مطلوب');
  const dup0 = await priorOperation(client, input.companyId, input.requestKey);
  if (dup0) return dup0;
  const allowed = FIELDS[input.entity];
  const patch = Object.fromEntries(Object.entries(input.patch).filter(([k]) => allowed.includes(k)));
  if (!Object.keys(patch).length) throw err('لا توجد حقول صالحة للتعديل');
  const before = await readDefinition(client, input.companyId, input.entity, input.id);
  if (!before) throw err('التعريف غير موجود ضمن هذه الشركة', 'NOT_FOUND');
  const after = { ...before, ...patch };
  const dup = await findDuplicate(client, input.companyId, input.entity, input.id, after);
  if (dup && !(patch.is_active === false && Object.keys(patch).length === 1)) {
    throw Object.assign(err('يوجد تعريف مطابق بعد التعديل — استخدم الدمج بدل التعديل', 'DUPLICATE'), { duplicateId: dup.id });
  }
  if (input.entity === 'color' && ('name_ar' in patch || 'name_tr' in patch || 'color_code' in patch || 'supplier_color_code' in patch)) {
    await assertColorEditNoConflict(client, input.companyId, input.id, colorKey(after as never));
  }
  const opId = await logOperation(client, input.companyId, 'EDIT_' + input.entity.toUpperCase(), input.requestKey, input.reason, input.userId);
  const b: Record<string, unknown> = {}, a: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) { b[k] = before[k] ?? null; a[k] = patch[k] ?? null; }
  await writeDefinition(client, input.companyId, input.entity, input.id, a);
  await logChange(client, opId, input.entity, input.id, b, a);
  return { operationId: opId, duplicate: false, summary: { changed: Object.keys(patch) } };
}

export interface MergeInput {
  companyId: string; userId: string | null; entity: Entity;
  sourceId: string; targetId: string;
  /** للألوان: الخامة التي يتم الدمج داخلها (اللون عام للشركة) */
  withinItemId?: string;
  reason: string; requestKey: string;
}

/** دمج: يُعاد ربط أتواب المصدر بالهدف، ثم يُعطَّل المصدر إن لم يبقَ ما يستخدمه (لا حذف). */
export async function mergeDefinitions(client: Db, input: MergeInput) {
  if (!input.reason?.trim()) throw err('سبب العملية مطلوب');
  const dup0 = await priorOperation(client, input.companyId, input.requestKey);
  if (dup0) return dup0;
  if (input.sourceId === input.targetId) throw err('المصدر والهدف متطابقان');
  const src = await readDefinition(client, input.companyId, input.entity, input.sourceId);
  const tgt = await readDefinition(client, input.companyId, input.entity, input.targetId);
  if (!src || !tgt) throw err('المصدر أو الهدف غير موجود ضمن هذه الشركة', 'NOT_FOUND');
  let rolls: any[];
  if (input.entity === 'item') {
    rolls = (await client.query(`SELECT id FROM fabric_rolls WHERE company_id=$1 AND item_id=$2`, [input.companyId, input.sourceId])).rows;
  } else {
    if (!input.withinItemId) throw err('دمج الألوان يتطلب تحديد الخامة');
    rolls = (await client.query(`SELECT id FROM fabric_rolls WHERE company_id=$1 AND item_id=$2 AND color_id=$3`, [input.companyId, input.withinItemId, input.sourceId])).rows;
  }
  await assertNoMergeConflict(client, input, rolls.map((r) => r.id));
  await client.query("SELECT set_config('app.taxonomy_bulk','on',true)");
  const opId = await logOperation(client, input.companyId, 'MERGE_' + input.entity.toUpperCase(), input.requestKey, input.reason, input.userId);
  let movedRolls = 0;
  if (rolls.length) {
    const ids = rolls.map((r) => r.id);
    const targetItemId = input.entity === 'item' ? input.targetId : input.withinItemId!;
    const targetColorId = input.entity === 'item' ? null : input.targetId;
    const locked = await client.query(
      `SELECT id, barcode, item_id, color_id, variant_id FROM fabric_rolls WHERE company_id=$1 AND id = ANY($2::uuid[]) FOR UPDATE`,
      [input.companyId, ids]);
    const cache = new Map<string, string | null>();
    for (const x of locked.rows) {
      const colorId: string | null = targetColorId || x.color_id;
      const k = String(colorId);
      if (!cache.has(k)) cache.set(k, colorId ? await ensureVariant(client, input.companyId, targetItemId, colorId) : null);
      const variantId = cache.get(k) ?? null;
      await client.query(
        `INSERT INTO taxonomy_operation_rolls(operation_id,roll_id,barcode,before_item_id,before_color_id,before_variant_id,after_item_id,after_color_id,after_variant_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [opId, x.id, x.barcode, x.item_id, x.color_id, x.variant_id, targetItemId, colorId, variantId]);
      await client.query(`UPDATE fabric_rolls SET item_id=$1,color_id=$2,variant_id=$3 WHERE id=$4 AND company_id=$5`,
        [targetItemId, colorId, variantId, x.id, input.companyId]);
      movedRolls += 1;
    }
  }
  const left = input.entity === 'item'
    ? await client.query(`SELECT 1 FROM fabric_rolls WHERE company_id=$1 AND item_id=$2 LIMIT 1`, [input.companyId, input.sourceId])
    : await client.query(`SELECT 1 FROM fabric_rolls WHERE company_id=$1 AND color_id=$2 LIMIT 1`, [input.companyId, input.sourceId]);
  let deactivated = false;
  if (!left.rows.length && src.is_active !== false) {
    await writeDefinition(client, input.companyId, input.entity, input.sourceId, { is_active: false });
    await logChange(client, opId, input.entity, input.sourceId, { is_active: src.is_active ?? true }, { is_active: false });
    deactivated = true;
  }
  const summary = { movedRolls, deactivatedSource: deactivated, sourceId: input.sourceId, targetId: input.targetId };
  await client.query(`UPDATE taxonomy_operations SET summary=$2::jsonb WHERE id=$1`, [opId, JSON.stringify(summary)]);
  return { operationId: opId, duplicate: false, summary };
}

type ColorKey = { name: string; code: string; label: string };
const colorKey = (c: { name_ar?: string | null; name_tr?: string | null; color_code?: string | null; supplier_color_code?: string | null }): ColorKey => {
  const name = c.name_ar || c.name_tr || '', code = c.color_code || c.supplier_color_code || '';
  return { name: norm(name), code: norm(code), label: `${name} / ${code}` };
};
const clash = (a: ColorKey, b: ColorKey) => !!a.name && !!a.code && !!b.name && !!b.code && ((a.name === b.name && a.code !== b.code) || (a.code === b.code && a.name !== b.name));

/** قبل الدمج: لا يُسمح بدمج يُنشئ تعارض ألوان داخل الخامة الهدف؛ يُحسم بقرار تعارض أولاً. */
async function assertNoMergeConflict(db: Db, input: MergeInput, movedRollIds: string[]) {
  const colorSql = `SELECT DISTINCT c.name_ar, c.name_tr, c.color_code, c.supplier_color_code FROM fabric_rolls r JOIN fabric_colors c ON c.id=r.color_id`;
  if (input.entity === 'item') {
    const moving = (await db.query(`${colorSql} WHERE r.company_id=$1 AND r.id = ANY($2::uuid[])`, [input.companyId, movedRollIds])).rows.map(colorKey);
    const there = (await db.query(`${colorSql} WHERE r.company_id=$1 AND r.item_id=$2`, [input.companyId, input.targetId])).rows.map(colorKey);
    for (const a of moving) for (const b of there) {
      if (clash(a, b)) throw Object.assign(err(`لا يمكن الدمج: التعارض بين «${a.label}» و«${b.label}» داخل الخامة الهدف — احسمه أولاً من «قرارات التعارض»`, 'CONFLICT'), {});
    }
    return;
  }
  const tgt = (await db.query(`SELECT name_ar, name_tr, color_code, supplier_color_code FROM fabric_colors WHERE id=$1`, [input.targetId])).rows[0];
  const t = colorKey(tgt);
  const rest = (await db.query(`${colorSql} WHERE r.company_id=$1 AND r.item_id=$2 AND NOT (r.id = ANY($3::uuid[])) AND r.color_id<>$4`, [input.companyId, input.withinItemId, movedRollIds, input.targetId])).rows.map(colorKey);
  for (const b of rest) if (clash(t, b)) throw Object.assign(err(`لا يمكن الدمج: اللون الهدف «${t.label}» يتعارض مع «${b.label}» داخل الخامة`, 'CONFLICT'), {});
}

/** قبل تعديل اسم/كود لون: لا يُسمح بتعارض جديد داخل أي خامة يُستخدم فيها. */
export async function assertColorEditNoConflict(db: Db, companyId: string, colorId: string, next: ColorKey) {
  const r = await db.query(
    `SELECT DISTINCT r2.item_id, c.name_ar, c.name_tr, c.color_code, c.supplier_color_code
       FROM fabric_rolls r JOIN fabric_rolls r2 ON r2.item_id=r.item_id AND r2.company_id=r.company_id AND r2.color_id<>r.color_id
       JOIN fabric_colors c ON c.id=r2.color_id
      WHERE r.company_id=$1 AND r.color_id=$2`, [companyId, colorId]);
  for (const row of r.rows) {
    const b = colorKey(row);
    if (clash(next, b)) throw Object.assign(err(`لا يمكن التعديل: التعريف الجديد «${next.label}» يتعارض مع «${b.label}» داخل خامة تستخدمه`, 'CONFLICT'), {});
  }
}
