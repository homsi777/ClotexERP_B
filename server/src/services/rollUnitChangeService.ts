import type { PoolClient } from 'pg';

type Db = Pick<PoolClient, 'query'>;
export type TargetUnit = 'KG' | 'METER';

export interface UnitChangeRow {
  rollId: string; barcode: string; itemName: string; colorName: string | null; status: string;
  currentUnit: 'METER' | 'KG'; currentQty: number; newQty: number | null; suggestedQty: number | null;
  recordedWeightKg: number | null; recordedLengthM: number | null;
  currentUnitCost: number | null; newUnitCost: number | null; currency: string | null;
  totalValue: number | null; currentSalePrice: number | null; newSalePrice: number | null;
  blockers: string[]; warnings: string[]; skipped?: string;
}
export interface UnitChangePreview { targetUnit: TargetUnit; rows: UnitChangeRow[]; blocked: number; ready: number; skipped: number }

function err(message: string, code: string, extra: Record<string, unknown> = {}) { return Object.assign(new Error(message), { code, ...extra }); }
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** اقتراح الكمية الجديدة: كغ ← الوزن المسجّل؛ متر ← الطول المرجعي أو تقدير من الوزن/العرض/GSM. */
export function suggestQty(target: TargetUnit, r: { length_m: unknown; actual_weight_kg: unknown; calculated_weight_kg: unknown; reference_length_m: unknown; width_cm: unknown; gsm: unknown }): number | null {
  if (target === 'KG') {
    const w = num(r.actual_weight_kg) || num(r.calculated_weight_kg);
    return w && w > 0 ? r3(w) : null;
  }
  const ref = num(r.reference_length_m);
  if (ref && ref > 0) return r3(ref);
  const kg = num(r.length_m), width = num(r.width_cm), gsm = num(r.gsm);
  if (kg && width && gsm && kg > 0 && width > 0 && gsm > 0) return r3((kg * 1000) / (gsm * (width / 100)));
  return null;
}

const SELECT = `
  SELECT fr.id, fr.barcode, fr.status, fr.entry_basis, fr.length_m, fr.actual_weight_kg, fr.calculated_weight_kg, fr.original_weight_kg,
         fr.reference_length_m, fr.width_cm, fr.gsm, fr.unit_cost, fr.currency_code, fr.updated_at,
         fi.name AS item_name, fi.default_selling_price, fc.name_ar AS color_name,
         EXISTS (SELECT 1 FROM inventory_roll_reservations rr WHERE rr.company_id=fr.company_id AND rr.roll_id=fr.id AND rr.released_at IS NULL) AS reserved,
         EXISTS (SELECT 1 FROM inventory_transfer_lines tl JOIN inventory_transfers t ON t.id=tl.transfer_id AND t.company_id=tl.company_id
                  WHERE tl.company_id=fr.company_id AND tl.fabric_roll_id=fr.id AND t.status NOT IN ('COMPLETED','CANCELLED','RECEIVED','CLOSED')) AS in_open_transfer,
         EXISTS (SELECT 1 FROM stocktake_scans ss JOIN stocktake_sessions s ON s.id=ss.session_id AND s.company_id=ss.company_id
                  WHERE ss.company_id=fr.company_id AND ss.roll_id=fr.id AND s.status NOT IN ('CLOSED','CANCELLED')) AS in_open_stocktake,
         EXISTS (SELECT 1 FROM fabric_rolls ch WHERE ch.company_id=fr.company_id AND ch.cut_from_roll_id=fr.id) AS has_children
    FROM fabric_rolls fr
    JOIN fabric_items fi ON fi.id=fr.item_id AND fi.company_id=fr.company_id
    LEFT JOIN fabric_colors fc ON fc.id=fr.color_id`;

export async function previewUnitChange(db: Db, input: { companyId: string; rollIds: string[]; targetUnit: TargetUnit; overrides?: Record<string, number> }): Promise<UnitChangePreview> {
  const ids = [...new Set(input.rollIds)];
  if (!ids.length) throw err('لم تُحدَّد أتواب', 'VALIDATION');
  const res = await db.query(`${SELECT} WHERE fr.company_id=$1 AND fr.id = ANY($2::uuid[]) ORDER BY fr.barcode`, [input.companyId, ids]);
  const found = new Map(res.rows.map((x: any) => [x.id, x]));
  const rows: UnitChangeRow[] = [];
  for (const id of ids) {
    const x: any = found.get(id);
    if (!x) { rows.push({ rollId: id, barcode: '', itemName: '', colorName: null, status: '', currentUnit: 'METER', currentQty: 0, newQty: null, suggestedQty: null, recordedWeightKg: null, recordedLengthM: null, currentUnitCost: null, newUnitCost: null, currency: null, totalValue: null, currentSalePrice: null, newSalePrice: null, blockers: [], warnings: [], skipped: 'توب غير موجود ضمن الشركة' }); continue; }
    const cur: 'METER' | 'KG' = x.entry_basis === 'WEIGHT' ? 'KG' : 'METER';
    const qty = Number(x.length_m);
    const base = {
      rollId: x.id, barcode: x.barcode, itemName: x.item_name, colorName: x.color_name, status: x.status, currentUnit: cur, currentQty: qty,
      recordedWeightKg: cur === 'KG' ? qty : num(x.actual_weight_kg) ?? num(x.calculated_weight_kg),
      recordedLengthM: cur === 'METER' ? qty : num(x.reference_length_m),
      currentUnitCost: num(x.unit_cost), currency: x.currency_code, currentSalePrice: num(x.default_selling_price),
    };
    if (cur === (input.targetUnit === 'KG' ? 'KG' : 'METER')) {
      rows.push({ ...base, newQty: null, suggestedQty: null, newUnitCost: null, totalValue: null, newSalePrice: null, blockers: [], warnings: [], skipped: 'التوب بالوحدة المطلوبة أصلاً' });
      continue;
    }
    const suggested = suggestQty(input.targetUnit, x);
    const wanted = input.overrides?.[x.id];
    const newQty = wanted !== undefined ? Number(wanted) : suggested;
    const blockers: string[] = []; const warnings: string[] = [];
    if (x.status !== 'AVAILABLE') blockers.push(`حالة التوب ${x.status} — يُسمح بتغيير الوحدة للأتواب المتاحة فقط`);
    if (x.reserved) blockers.push('التوب محجوز لمستند/طلب — حرّر الحجز أولاً');
    if (x.in_open_transfer) blockers.push('التوب ضمن مناقلة مفتوحة');
    if (x.in_open_stocktake) blockers.push('التوب ضمن جرد مفتوح');
    if (x.has_children) blockers.push('تفرّعت من التوب قطع (قصّ) — لا يُغيَّر');
    if (newQty === null || !Number.isFinite(newQty) || newQty <= 0) blockers.push('الكمية الجديدة غير محدّدة — أدخلها يدوياً');
    const cost = num(x.unit_cost);
    const value = cost !== null ? r4(cost * qty) : null;
    const nUnitCost = value !== null && newQty && newQty > 0 ? r4(value / newQty) : null;
    const price = num(x.default_selling_price);
    const nPrice = price !== null && newQty && newQty > 0 ? r4((price * qty) / newQty) : null;
    if (cost === null) warnings.push('لا تكلفة مسجّلة على التوب');
    if (suggested !== null && newQty && Math.abs(newQty - suggested) / suggested > 0.2) warnings.push('الكمية المدخلة تبعد أكثر من 20٪ عن المقترحة');
    rows.push({ ...base, newQty: newQty !== null && Number.isFinite(newQty) ? r3(newQty) : null, suggestedQty: suggested, newUnitCost: nUnitCost, totalValue: value, newSalePrice: nPrice, blockers, warnings });
  }
  const live = rows.filter((r) => !r.skipped);
  return { targetUnit: input.targetUnit, rows, blocked: live.filter((r) => r.blockers.length).length, ready: live.filter((r) => !r.blockers.length).length, skipped: rows.length - live.length };
}

/** تحويل القيم الحية للتوب إلى لقطة قبل/بعد. */
function snapshot(x: any) {
  return { entry_basis: x.entry_basis, length_m: Number(x.length_m), actual_weight_kg: num(x.actual_weight_kg), calculated_weight_kg: num(x.calculated_weight_kg),
    original_weight_kg: num(x.original_weight_kg), reference_length_m: num(x.reference_length_m), unit_cost: num(x.unit_cost) };
}

export interface ApplyUnitInput { companyId: string; userId: string | null; rollIds: string[]; targetUnit: TargetUnit; overrides?: Record<string, number>; reason: string; requestKey: string }

export async function applyUnitChange(client: Db, input: ApplyUnitInput) {
  const prior = (await client.query(`SELECT id, summary FROM roll_unit_operations WHERE company_id=$1 AND request_key=$2`, [input.companyId, input.requestKey])).rows[0];
  if (prior) return { operationId: prior.id, summary: prior.summary, replayed: true };
  const ids = [...new Set(input.rollIds)].sort();
  await client.query(`SELECT 1 FROM fabric_rolls WHERE company_id=$1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE`, [input.companyId, ids]);
  const pv = await previewUnitChange(client, input);
  const bad = pv.rows.filter((r) => !r.skipped && r.blockers.length);
  if (bad.length) throw err(`تعذّر التنفيذ: ${bad.length} توب عليه موانع`, 'CONFLICT', { conflicts: bad.map((b) => `${b.barcode}: ${b.blockers.join('، ')}`) });
  const todo = pv.rows.filter((r) => !r.skipped);
  if (!todo.length) throw err('لا أتواب تحتاج تغيير الوحدة', 'VALIDATION');
  const op = (await client.query(
    `INSERT INTO roll_unit_operations(company_id, request_key, target_unit, reason, user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [input.companyId, input.requestKey, input.targetUnit, input.reason, input.userId])).rows[0];
  let valueBefore = 0, valueAfter = 0;
  for (const row of todo) {
    const cur = (await client.query(`${SELECT} WHERE fr.company_id=$1 AND fr.id=$2`, [input.companyId, row.rollId])).rows[0];
    const before = snapshot(cur);
    const q = row.newQty as number;
    const value = row.totalValue;
    const newCost = row.newUnitCost;
    if (input.targetUnit === 'KG') {
      // الكمية الأساسية = كغ؛ الطول الأصلي يبقى معلومة تقنية
      await client.query(
        `UPDATE fabric_rolls SET entry_basis='WEIGHT', reference_length_m=$3, length_m=$4, actual_weight_kg=$4, original_weight_kg=$4,
                unit_cost=$5, updated_at=now() WHERE id=$1 AND company_id=$2`,
        [row.rollId, input.companyId, before.length_m, q, newCost]);
    } else {
      // الكمية الأساسية = متر؛ الوزن المسجّل يبقى مواصفة
      await client.query(
        `UPDATE fabric_rolls SET entry_basis='LENGTH', length_m=$3, actual_weight_kg=$4, reference_length_m=NULL,
                unit_cost=$5, updated_at=now() WHERE id=$1 AND company_id=$2`,
        [row.rollId, input.companyId, q, before.length_m, newCost]);
    }
    const after = snapshot((await client.query(`${SELECT} WHERE fr.company_id=$1 AND fr.id=$2`, [input.companyId, row.rollId])).rows[0]);
    await client.query(`INSERT INTO roll_unit_operation_rolls(operation_id, roll_id, barcode, before_data, after_data) VALUES ($1,$2,$3,$4,$5)`,
      [op.id, row.rollId, row.barcode, JSON.stringify(before), JSON.stringify(after)]);
    valueBefore += value ?? 0; valueAfter += newCost !== null ? newCost * q : 0;
  }
  const summary = { rolls: todo.length, targetUnit: input.targetUnit, valueBefore: r4(valueBefore), valueAfter: r4(valueAfter) };
  await client.query(`UPDATE roll_unit_operations SET summary=$2 WHERE id=$1`, [op.id, JSON.stringify(summary)]);
  return { operationId: op.id as string, summary, replayed: false };
}

export async function undoUnitChange(client: Db, companyId: string, operationId: string, userId: string | null) {
  const op = (await client.query(`SELECT * FROM roll_unit_operations WHERE company_id=$1 AND id=$2 FOR UPDATE`, [companyId, operationId])).rows[0];
  if (!op) throw err('العملية غير موجودة', 'NOT_FOUND');
  if (op.status === 'UNDONE') throw err('العملية متراجَع عنها مسبقاً', 'CONFLICT');
  const rolls = (await client.query(`SELECT * FROM roll_unit_operation_rolls WHERE operation_id=$1`, [operationId])).rows;
  const conflicts: string[] = [];
  const live = new Map<string, any>();
  for (const r of rolls) {
    const cur = (await client.query(`${SELECT} WHERE fr.company_id=$1 AND fr.id=$2 FOR UPDATE OF fr`, [companyId, r.roll_id])).rows[0];
    live.set(r.roll_id, cur);
    if (!cur) { conflicts.push(`${r.barcode}: التوب غير موجود`); continue; }
    const s = snapshot(cur), a = r.after_data;
    if (s.entry_basis !== a.entry_basis || s.length_m !== a.length_m) conflicts.push(`${r.barcode}: تغيّرت كميته بعد العملية (حركة لاحقة)`);
    else if (cur.reserved) conflicts.push(`${r.barcode}: محجوز الآن`);
    else if (cur.status !== 'AVAILABLE') conflicts.push(`${r.barcode}: حالته الآن ${cur.status}`);
  }
  if (conflicts.length) throw err('لا يمكن التراجع بأمان', 'CONFLICT', { conflicts });
  for (const r of rolls) {
    const b = r.before_data;
    await client.query(
      `UPDATE fabric_rolls SET entry_basis=$3, length_m=$4, actual_weight_kg=$5, calculated_weight_kg=$6, original_weight_kg=$7,
              reference_length_m=$8, unit_cost=$9, updated_at=now() WHERE id=$1 AND company_id=$2`,
      [r.roll_id, companyId, b.entry_basis, b.length_m, b.actual_weight_kg, b.calculated_weight_kg, b.original_weight_kg, b.reference_length_m, b.unit_cost]);
  }
  await client.query(`UPDATE roll_unit_operations SET status='UNDONE', undone_at=now(), undone_by=$2 WHERE id=$1`, [operationId, userId]);
  return { operationId, restored: rolls.length };
}

export async function listUnitOperations(db: Db, companyId: string, limit = 100) {
  return (await db.query(
    `SELECT o.id, o.target_unit, o.status, o.reason, o.summary, o.created_at, o.undone_at, u.full_name AS user_name
       FROM roll_unit_operations o LEFT JOIN users u ON u.id=o.user_id WHERE o.company_id=$1 ORDER BY o.created_at DESC LIMIT $2`, [companyId, limit])).rows;
}

export async function operationDetails(db: Db, companyId: string, operationId: string) {
  return (await db.query(
    `SELECT r.roll_id, r.barcode, r.before_data, r.after_data FROM roll_unit_operation_rolls r
       JOIN roll_unit_operations o ON o.id=r.operation_id WHERE o.company_id=$1 AND o.id=$2 ORDER BY r.barcode`, [companyId, operationId])).rows;
}

/** تحديد أتواب تصنيف (خامة/لون) المتاحة بالوحدة المعاكسة للهدف. */
export async function resolveRollsByClassification(db: Db, companyId: string, itemId: string, colorId: string | null, targetUnit: TargetUnit) {
  const basis = targetUnit === 'KG' ? 'LENGTH' : 'WEIGHT';
  return (await db.query(
    `SELECT id FROM fabric_rolls WHERE company_id=$1 AND item_id=$2 AND ($3::uuid IS NULL OR color_id=$3) AND status='AVAILABLE' AND entry_basis=$4 ORDER BY barcode LIMIT 5000`,
    [companyId, itemId, colorId, basis])).rows.map((r: any) => r.id as string);
}
