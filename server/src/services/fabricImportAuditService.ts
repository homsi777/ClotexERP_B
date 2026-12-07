/**
 * أداة تدقيق دائمة (قراءة فقط): تقارن مخزون الأتواب الحالي بسجلات الاستيراد الفعلية وبملفات Excel المرفوعة.
 * لا تكتب أي شيء في قاعدة البيانات — كل الاستعلامات SELECT.
 */
import { getPool } from '../db/pool.js';
import {
  classifyAuditRow,
  normCode,
  normText,
  qtyChanged,
  sameSourceRow,
  type AuditCategory,
  type AuditConfidence,
  type AuditIssue,
  type AuditSource,
} from './fabricImportAuditCore.js';

export interface UploadedAuditRow {
  seq: number;
  itemName: string;
  itemCode: string;
  colorName: string;
  colorNameTr?: string;
  colorCode: string;
  lotNo: string;
  quantity: number;
  unit: string;
  barcode?: string;
}
export interface UploadedAuditFile {
  fileName: string;
  /** يحدده المستخدم؛ وإلا يُبحث عن دفعة بنفس اسم الملف. */
  batchId?: string | null;
  rows: UploadedAuditRow[];
}

export interface AuditRowOut {
  fileName: string;
  batchId: string;
  rowNo: number;
  barcode: string;
  rollId: string | null;
  current: { itemName: string; itemCode: string; colorName: string; colorCode: string; lotNo: string };
  expected: { itemName: string; itemCode: string; colorName: string; colorCode: string; lotNo: string; quantity: number; unit: string };
  qtyOriginal: number;
  qtyCurrent: number | null;
  qtyChanged: boolean;
  rollStatus: string | null;
  warehouse: string | null;
  laterMovements: number;
  category: AuditCategory;
  issues: AuditIssue[];
  lotMismatch: boolean;
  reason: string;
  confidence: AuditConfidence;
  source: 'DB' | 'FILE';
}

export interface MergedItemGroup {
  itemId: string;
  itemName: string;
  itemCode: string;
  correctRolls: number;
  foreignRolls: number;
  foreign: Array<{
    expectedItemName: string;
    expectedItemCode: string;
    rolls: number;
    meters: number;
    kg: number;
    targetItemId: string | null;
  }>;
}

export interface MergedColorGroup {
  colorId: string | null;
  colorName: string;
  colorCode: string;
  correctRolls: number;
  foreignRolls: number;
  foreign: Array<{ expectedColorName: string; expectedColorCode: string; rolls: number }>;
}

export interface AuditReport {
  generatedAt: string;
  readOnly: true;
  batches: Array<{ batchId: string; fileName: string; createdAt: string; status: string; rowCount: number; matchedUploadedFile: string | null }>;
  /** تغطية السجلات: أي الدفعات يمكن تدقيقها بثقة وأيها يحتاج إعادة رفع الملف الأصلي. */
  coverage: Array<{
    batchId: string; fileName: string; createdAt: string; status: string; shape: 'STOCK' | 'PURCHASE' | 'NONE';
    rows: number; rowsWithSource: number; rowsLinkedToRoll: number; rollsReferencingBatch: number; rollsWithoutSourceRow: number;
    level: 'FULL' | 'PARTIAL' | 'NONE'; needsUpload: boolean; note: string;
  }>;
  /** تعارضات قائمة بالمخزون الحالي (ليست من هذا الاستيراد فقط). */
  conflictingClassifications: Array<{ kind: 'COLOR_MULTI_CODE' | 'CODE_MULTI_COLOR'; itemName: string; itemCode: string; subject: string; values: string[]; rolls: number }>;
  duplicateItems: Array<{ name: string; code: string; itemIds: string[]; rolls: number }>;
  summary: {
    /** الأتواب المدقَّقة بلا تكرار (توب واحد = مرة واحدة). */
    auditedRolls: number;
    /** أتواب لها تصنيف خاطئ بأي شكل — بلا تكرار. = المجموع الدقيق للمتأثر. */
    affectedRolls: number;
    /** عدّادات حصرية (تجمع إلى affectedRolls): مشكلة واحدة فقط لكل توب، أو multiIssue. */
    exclusive: { itemNameOnly: number; itemCodeOnly: number; colorNameOnly: number; colorCodeOnly: number; multiIssue: number };
    duplicateRollLinks: number;
    /** الأعداد التفصيلية أدناه متداخلة: توب بمشكلتين يظهر في عدّادين. */
    totalRows: number;
    matched: number;
    wrongItemName: number;
    wrongItemCode: number;
    wrongColorName: number;
    wrongColorCode: number;
    multiIssue: number;
    undetermined: number;
    lotMismatch: number;
    qtyChangedSinceImport: number;
    withLaterMovements: number;
    uploadedFileMismatch: number;
  };
  mergedItems: MergedItemGroup[];
  mergedColors: MergedColorGroup[];
  rows: AuditRowOut[];
  notes: string[];
}

interface DbRow {
  row_id: string;
  batch_id: string;
  row_no: number;
  raw_data: Record<string, unknown> | null;
  normalized_data: Record<string, unknown> | null;
  row_status: string;
  row_errors: unknown;
  file_name: string;
  batch_status: string;
  batch_created_at: string;
  extracted_metadata: Record<string, unknown> | null;
  roll_id: string | null;
  barcode: string | null;
  length_m: string | null;
  roll_status: string | null;
  roll_lot: string | null;
  entry_basis: string | null;
  item_id: string | null;
  item_name: string | null;
  internal_code: string | null;
  supplier_code: string | null;
  color_id: string | null;
  name_ar: string | null;
  name_tr: string | null;
  color_code: string | null;
  supplier_color_code: string | null;
  warehouse_name: string | null;
  later_movements: string | null;
}

const s = (v: unknown) => String(v ?? '').trim();
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

function sourceFromRaw(raw: Record<string, unknown> | null, normalized?: Record<string, unknown> | null): AuditSource {
  const r = raw ?? {};
  if (!('itemName' in r) && normalized && 'materialName' in normalized) {
    // استيراد فاتورة مشتريات Excel: المصدر هو الصف المطبَّع (قد يكون كود الخامة أُعيد تفسيره عند الاستيراد)
    return {
      itemName: s(normalized.materialName), itemCode: s(normalized.supplierMaterialCode) || s(normalized.internalMaterialCode) || s(normalized.materialCode) || s((raw as Record<string, unknown> | null)?.code),
      colorName: s(normalized.colorName), colorNameTr: s(normalized.colorNameTr), colorCode: s(normalized.colorCode) || s(normalized.supplierColorCode),
      lotNo: '', quantity: n(normalized.lengthM ?? normalized.quantity), unit: 'متر', barcode: s(normalized.barcode),
    };
  }
  return {
    itemName: s(r.itemName), itemCode: s(r.itemCode),
    colorName: s(r.colorName), colorNameTr: s(r.colorNameTr), colorCode: s(r.colorCode),
    lotNo: s(r.lotNo), quantity: n(r.quantity), unit: s(r.unit), barcode: s(r.barcode),
  };
}

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export async function listAuditableBatches(companyId: string, db: Queryable = getPool() as unknown as Queryable) {
  const r = await db.query(
    `SELECT b.id, b.file_name, b.sheet_name, b.status, b.created_at, b.row_count, b.created_roll_count,
            b.source_type, w.name AS warehouse_name
     FROM purchase_import_batches b
     LEFT JOIN warehouses w ON w.id = b.warehouse_id
     WHERE b.company_id = $1
       AND EXISTS (SELECT 1 FROM purchase_import_rows r WHERE r.batch_id = b.id AND (r.raw_data ? 'itemName' OR r.normalized_data ? 'materialName'))
     ORDER BY b.created_at DESC
     LIMIT 500`,
    [companyId],
  );
  return r.rows;
}

export async function runImportAudit(
  companyId: string,
  opts: { batchIds?: string[]; files?: UploadedAuditFile[] },
  db: Queryable = getPool() as unknown as Queryable,
): Promise<AuditReport> {
  const pool = db;
  const files = opts.files ?? [];
  const notes: string[] = [];

  // 1) تحديد الدفعات: المختارة صراحةً + دفعات الملفات المرفوعة (بالمعرّف أو باسم الملف)
  const wanted = new Set<string>(opts.batchIds ?? []);
  const fileBatch = new Map<UploadedAuditFile, string | null>();
  if (files.length) {
    const named = await pool.query(
      `SELECT id, file_name, status, created_at FROM purchase_import_batches
       WHERE company_id = $1 AND EXISTS (SELECT 1 FROM purchase_import_rows r WHERE r.batch_id = purchase_import_batches.id AND (r.raw_data ? 'itemName' OR r.normalized_data ? 'materialName'))
       ORDER BY created_at DESC`,
      [companyId],
    );
    for (const f of files) {
      let id: string | null = f.batchId ?? null;
      if (id && !named.rows.some((b: { id: string }) => b.id === id)) id = null;
      if (!id) {
        const same = named.rows.filter((b: { file_name: string }) => normText(b.file_name) === normText(f.fileName));
        const confirmed = same.find((b: { status: string }) => b.status === 'CONFIRMED') ?? same[0];
        id = confirmed?.id ?? null;
        if (same.length > 1) notes.push(`الملف «${f.fileName}» له ${same.length} دفعات استيراد؛ استُخدمت الأحدث المؤكدة. اختر الدفعة يدوياً إن لزم.`);
      }
      if (!id) notes.push(`لا توجد دفعة استيراد باسم «${f.fileName}» — لا يمكن ربط صفوف هذا الملف بالمخزون.`);
      fileBatch.set(f, id);
      if (id) wanted.add(id);
    }
  }

  // 2) صفوف الاستيراد وتصنيف أتوابها الحالي (قراءة فقط)
  const params: unknown[] = [companyId];
  let where = `r.company_id = $1 AND (r.raw_data ? 'itemName' OR r.normalized_data ? 'materialName')`;
  if (wanted.size) { params.push([...wanted]); where += ` AND r.batch_id = ANY($2::uuid[])`; }
  const dbRes = await pool.query(
    `SELECT r.id AS row_id, r.batch_id, r.row_no, r.raw_data, r.normalized_data, r.status AS row_status, r.errors AS row_errors,
            b.file_name, b.status AS batch_status, b.created_at AS batch_created_at, b.extracted_metadata,
            fr.id AS roll_id, fr.barcode, fr.length_m, fr.status AS roll_status, fr.lot_no AS roll_lot, fr.entry_basis,
            it.id AS item_id, it.name AS item_name, it.internal_code, it.supplier_code,
            c.id AS color_id, c.name_ar, c.name_tr, c.color_code, c.supplier_color_code,
            w.name AS warehouse_name,
            (SELECT count(*) FROM inventory_movements m
              WHERE m.roll_id = fr.id AND m.movement_type NOT IN ('OPENING','PURCHASE_RECEIPT','MANUAL_CREATE')) AS later_movements
     FROM purchase_import_rows r
     JOIN purchase_import_batches b ON b.id = r.batch_id AND b.company_id = r.company_id
     LEFT JOIN fabric_rolls fr ON fr.id = r.created_roll_id AND fr.company_id = r.company_id
     LEFT JOIN fabric_items it ON it.id = fr.item_id
     LEFT JOIN fabric_colors c ON c.id = fr.color_id
     LEFT JOIN warehouses w ON w.id = fr.warehouse_id
     WHERE ${where}
     ORDER BY b.created_at, r.row_no
     LIMIT 100000`,
    params,
  ) as { rows: DbRow[] };
  const dbRows = dbRes.rows;

  // فهرس الخامات الموجودة (لاقتراح الوجهة الصحيحة للأتواب المدمجة خطأً)
  const items = await pool.query(
    `SELECT id, name, internal_code, supplier_code FROM fabric_items WHERE company_id = $1 AND is_active = true`,
    [companyId],
  );
  const itemIndex = new Map<string, string>();
  for (const it of (items.rows as Array<{ id: string; name: string; internal_code: string; supplier_code: string | null }>)) {
    for (const code of [it.supplier_code, it.internal_code]) {
      const k = `${normText(it.name)}\u0000${normCode(code)}`;
      if (normCode(code) && !itemIndex.has(k)) itemIndex.set(k, it.id);
    }
  }

  // 3) ملفات مرفوعة بحسب الدفعة والتسلسل
  const uploadedBySlot = new Map<string, { file: UploadedAuditFile; row: UploadedAuditRow }>();
  const matchedFileByBatch = new Map<string, string>();
  for (const [f, id] of fileBatch) {
    if (!id) continue;
    matchedFileByBatch.set(id, f.fileName);
    for (const row of f.rows) uploadedBySlot.set(`${id}:${row.seq}`, { file: f, row });
  }

  const out: AuditRowOut[] = [];
  let uploadedFileMismatch = 0;
  for (const d of dbRows) {
    const stored = sourceFromRaw(d.raw_data, d.normalized_data);
    const purchaseShape = !(d.raw_data && 'itemName' in d.raw_data);
    const up = uploadedBySlot.get(`${d.batch_id}:${d.row_no}`);
    const expectedSrc: AuditSource = up
      ? { itemName: s(up.row.itemName), itemCode: s(up.row.itemCode), colorName: s(up.row.colorName), colorNameTr: s(up.row.colorNameTr),
          colorCode: s(up.row.colorCode), lotNo: s(up.row.lotNo), quantity: n(up.row.quantity), unit: s(up.row.unit), barcode: s(up.row.barcode) }
      : stored;
    const layout = s(d.extracted_metadata?.importLayout);

    const base = {
      fileName: d.file_name, batchId: d.batch_id, rowNo: d.row_no, rollId: d.roll_id,
      barcode: s(d.barcode),
      expected: {
        itemName: expectedSrc.itemName, itemCode: expectedSrc.itemCode,
        colorName: expectedSrc.colorName || s(expectedSrc.colorNameTr), colorCode: expectedSrc.colorCode,
        lotNo: expectedSrc.lotNo, quantity: expectedSrc.quantity, unit: expectedSrc.unit,
      },
      qtyOriginal: expectedSrc.quantity,
      source: up ? ('FILE' as const) : ('DB' as const),
    };

    if (!d.roll_id || d.row_status !== 'IMPORTED' || !d.item_id) {
      out.push({
        ...base,
        current: { itemName: '', itemCode: '', colorName: '', colorCode: '', lotNo: '' },
        qtyCurrent: null, qtyChanged: false, rollStatus: null, warehouse: null, laterMovements: 0,
        category: 'UNDETERMINED', issues: [], lotMismatch: false,
        reason: d.row_status === 'IMPORTED' ? 'التوب المرتبط بالصف غير موجود' : `الصف لم يُستورد (الحالة: ${d.row_status})`,
        confidence: 'LOW',
      });
      continue;
    }

    const verdict = classifyAuditRow(expectedSrc, {
      itemName: s(d.item_name), internalCode: s(d.internal_code), supplierCode: s(d.supplier_code),
      colorNameAr: s(d.name_ar), colorNameTr: s(d.name_tr), colorCode: s(d.color_code), supplierColorCode: s(d.supplier_color_code),
      lotNo: s(d.roll_lot),
    });

    let confidence: AuditConfidence = 'HIGH';
    let reason = verdict.reason;
    if (up && !sameSourceRow(stored, expectedSrc)) {
      confidence = 'MEDIUM';
      uploadedFileMismatch += 1;
      reason += ' — الملف المرفوع يختلف عن الصف المخزَّن بسجل الاستيراد (اعتُمد الملف)';
    } else if (!up && purchaseShape) {
      confidence = 'MEDIUM';
      reason += ' — استيراد فاتورة مشتريات: المصدر الصف المطبَّع (قد يُعاد تفسير كود الخامة عند الاستيراد)';
    } else if (!up && layout && layout !== 'flat_item_color_qty') {
      confidence = 'MEDIUM';
      reason += ' — تخطيط ملف غير صريح الأعمدة (قد يعيد السيرفر تفسير الأكواد)';
    }

    const qtyCurrent = n(d.length_m);
    const later = n(d.later_movements);
    out.push({
      ...base,
      current: {
        itemName: s(d.item_name),
        itemCode: s(d.supplier_code) || s(d.internal_code),
        colorName: s(d.name_ar) || s(d.name_tr),
        colorCode: s(d.color_code) || s(d.supplier_color_code),
        lotNo: s(d.roll_lot),
      },
      qtyCurrent,
      qtyChanged: qtyChanged(expectedSrc.quantity, qtyCurrent),
      rollStatus: d.roll_status, warehouse: d.warehouse_name, laterMovements: later,
      category: verdict.category, issues: verdict.issues, lotMismatch: verdict.lotMismatch,
      reason, confidence,
    });
  }

  // 3ب) أتواب مرتبطة بدفعة استيراد لكن بلا صف مصدر في السجل → تعذّر تحديد المصدر (تحتاج رفع الملف الأصلي)
  const unlinked = await pool.query(
    `SELECT fr.id AS roll_id, fr.barcode, fr.length_m, fr.status, fr.lot_no, fr.import_batch_id AS batch_id,
            b.file_name, it.name AS item_name, it.internal_code, it.supplier_code, c.name_ar, c.name_tr, c.color_code, w.name AS warehouse_name
     FROM fabric_rolls fr
     JOIN purchase_import_batches b ON b.id = fr.import_batch_id
     JOIN fabric_items it ON it.id = fr.item_id
     LEFT JOIN fabric_colors c ON c.id = fr.color_id
     LEFT JOIN warehouses w ON w.id = fr.warehouse_id
     WHERE fr.company_id = $1 ${wanted.size ? 'AND fr.import_batch_id = ANY($2::uuid[])' : ''}
       AND NOT EXISTS (SELECT 1 FROM purchase_import_rows x WHERE x.created_roll_id = fr.id)
     LIMIT 100000`,
    wanted.size ? [companyId, [...wanted]] : [companyId],
  );
  for (const u of unlinked.rows as Array<Record<string, string | null>>) {
    out.push({
      fileName: s(u.file_name), batchId: s(u.batch_id), rowNo: 0, barcode: s(u.barcode), rollId: s(u.roll_id),
      current: { itemName: s(u.item_name), itemCode: s(u.supplier_code) || s(u.internal_code), colorName: s(u.name_ar) || s(u.name_tr), colorCode: s(u.color_code), lotNo: s(u.lot_no) },
      expected: { itemName: '', itemCode: '', colorName: '', colorCode: '', lotNo: '', quantity: 0, unit: '' },
      qtyOriginal: 0, qtyCurrent: n(u.length_m), qtyChanged: false, rollStatus: s(u.status), warehouse: s(u.warehouse_name) || null, laterMovements: 0,
      category: 'UNDETERMINED', issues: [], lotMismatch: false,
      reason: 'التوب مرتبط بدفعة استيراد لكن لا صف مصدر له في السجل — ارفع ملف الدفعة الأصلي للمقارنة',
      confidence: 'LOW', source: 'DB',
    });
  }

  // 4) صفوف الملف المرفوع التي لا مقابل لها بسجل الاستيراد
  for (const [f, id] of fileBatch) {
    if (!id) continue;
    const have = new Set(dbRows.filter((d) => d.batch_id === id).map((d) => d.row_no));
    const missing = f.rows.filter((r) => !have.has(r.seq)).length;
    if (missing) notes.push(`الملف «${f.fileName}»: ${missing} صفاً غير موجود بسجل الاستيراد المقابل.`);
  }

  // 5) التصنيفات المدمجة خطأً
  const itemGroups = new Map<string, MergedItemGroup>();
  const colorGroups = new Map<string, MergedColorGroup>();
  const rollById = new Map(dbRows.filter((d) => d.roll_id).map((d) => [`${d.batch_id}:${d.row_no}`, d]));
  for (const r of out) {
    if (r.category === 'UNDETERMINED') continue;
    const d = rollById.get(`${r.batchId}:${r.rowNo}`)!;
    const ig = itemGroups.get(d.item_id!) ?? {
      itemId: d.item_id!, itemName: r.current.itemName, itemCode: r.current.itemCode, correctRolls: 0, foreignRolls: 0, foreign: [],
    };
    if (r.issues.includes('ITEM_NAME') || r.issues.includes('ITEM_CODE')) {
      ig.foreignRolls += 1;
      let f = ig.foreign.find((x) => normText(x.expectedItemName) === normText(r.expected.itemName) && normCode(x.expectedItemCode) === normCode(r.expected.itemCode));
      if (!f) {
        f = {
          expectedItemName: r.expected.itemName, expectedItemCode: r.expected.itemCode, rolls: 0, meters: 0, kg: 0,
          targetItemId: itemIndex.get(`${normText(r.expected.itemName)}\u0000${normCode(r.expected.itemCode)}`) ?? null,
        };
        ig.foreign.push(f);
      }
      f.rolls += 1;
      const q = r.qtyCurrent ?? 0;
      if (d.entry_basis === 'WEIGHT') f.kg = Math.round((f.kg + q) * 1000) / 1000; else f.meters = Math.round((f.meters + q) * 1000) / 1000;
    } else ig.correctRolls += 1;
    itemGroups.set(d.item_id!, ig);

    const ck = d.color_id ?? 'none';
    const cg = colorGroups.get(ck) ?? {
      colorId: d.color_id, colorName: r.current.colorName, colorCode: r.current.colorCode, correctRolls: 0, foreignRolls: 0, foreign: [],
    };
    if (r.issues.includes('COLOR_NAME') || r.issues.includes('COLOR_CODE')) {
      cg.foreignRolls += 1;
      let f = cg.foreign.find((x) => normText(x.expectedColorName) === normText(r.expected.colorName) && normCode(x.expectedColorCode) === normCode(r.expected.colorCode));
      if (!f) { f = { expectedColorName: r.expected.colorName, expectedColorCode: r.expected.colorCode, rolls: 0 }; cg.foreign.push(f); }
      f.rolls += 1;
    } else cg.correctRolls += 1;
    colorGroups.set(ck, cg);
  }

  const has = (r: AuditRowOut, i: AuditIssue) => r.issues.includes(i);
  const rollIds = out.filter((r) => r.rollId).map((r) => r.rollId as string);
  const distinctRolls = new Set(rollIds);
  const affected = out.filter((r) => r.category !== 'MATCH' && r.category !== 'UNDETERMINED');
  const summary = {
    auditedRolls: distinctRolls.size,
    affectedRolls: new Set(affected.map((r) => r.rollId)).size,
    exclusive: {
      itemNameOnly: out.filter((r) => r.category === 'WRONG_ITEM_NAME').length,
      itemCodeOnly: out.filter((r) => r.category === 'WRONG_ITEM_CODE').length,
      colorNameOnly: out.filter((r) => r.category === 'WRONG_COLOR_NAME').length,
      colorCodeOnly: out.filter((r) => r.category === 'WRONG_COLOR_CODE').length,
      multiIssue: out.filter((r) => r.category === 'MULTI').length,
    },
    duplicateRollLinks: rollIds.length - distinctRolls.size,
    totalRows: out.length,
    matched: out.filter((r) => r.category === 'MATCH').length,
    wrongItemName: out.filter((r) => has(r, 'ITEM_NAME')).length,
    wrongItemCode: out.filter((r) => has(r, 'ITEM_CODE')).length,
    wrongColorName: out.filter((r) => has(r, 'COLOR_NAME')).length,
    wrongColorCode: out.filter((r) => has(r, 'COLOR_CODE')).length,
    multiIssue: out.filter((r) => r.category === 'MULTI').length,
    formatOnly: out.filter((r) => r.category === 'FORMAT_ONLY').length,
    undetermined: out.filter((r) => r.category === 'UNDETERMINED').length,
    lotMismatch: out.filter((r) => r.lotMismatch).length,
    qtyChangedSinceImport: out.filter((r) => r.qtyChanged).length,
    withLaterMovements: out.filter((r) => r.laterMovements > 0).length,
    uploadedFileMismatch,
  };

  const batchRows = new Map<string, { fileName: string; createdAt: string; status: string; n: number }>();
  for (const d of dbRows) {
    const b = batchRows.get(d.batch_id) ?? { fileName: d.file_name, createdAt: String(d.batch_created_at), status: d.batch_status, n: 0 };
    b.n += 1; batchRows.set(d.batch_id, b);
  }

  const cov = await pool.query(
    `SELECT b.id, b.file_name, b.created_at, b.status,
            count(r.id)::int AS rows,
            (count(*) FILTER (WHERE r.raw_data ? 'itemName' OR r.normalized_data ? 'materialName'))::int AS rows_with_source,
            count(r.created_roll_id)::int AS rows_linked,
            coalesce(bool_or(r.raw_data ? 'itemName'), false) AS has_stock,
            coalesce(bool_or(r.normalized_data ? 'materialName' AND NOT (r.raw_data ? 'itemName')), false) AS has_purchase,
            (SELECT count(*) FROM fabric_rolls fr WHERE fr.import_batch_id = b.id)::int AS rolls_ref,
            (SELECT count(*) FROM fabric_rolls fr WHERE fr.import_batch_id = b.id
               AND NOT EXISTS (SELECT 1 FROM purchase_import_rows x WHERE x.created_roll_id = fr.id))::int AS rolls_nolink
     FROM purchase_import_batches b LEFT JOIN purchase_import_rows r ON r.batch_id = b.id
     WHERE b.company_id = $1
     GROUP BY b.id ORDER BY b.created_at`,
    [companyId],
  );
  const coverage = (cov.rows as Array<Record<string, any>>).map((c) => {
    const shape: 'STOCK' | 'PURCHASE' | 'NONE' = c.has_stock ? 'STOCK' : c.has_purchase ? 'PURCHASE' : 'NONE';
    const level: 'FULL' | 'PARTIAL' | 'NONE' = shape === 'NONE' || c.rows_linked === 0 ? 'NONE'
      : shape === 'STOCK' && c.rolls_nolink === 0 && c.rows_linked === c.rows ? 'FULL' : 'PARTIAL';
    const needsUpload = level !== 'FULL' && (c.rolls_ref > 0 || c.rows > 0);
    const note = level === 'FULL' ? 'سجل كامل: صف المصدر + معرّف التوب'
      : level === 'NONE' ? 'لا يحتفظ السجل بالصف الأصلي أو بربط التوب — ارفع ملف هذه الدفعة للمقارنة'
      : shape === 'PURCHASE' ? 'استيراد فاتورة مشتريات: المصدر الصف المطبَّع؛ يُفضَّل رفع الملف الأصلي للتأكيد'
      : `${c.rolls_nolink} توب بلا صف مصدر و${c.rows - c.rows_linked} صف بلا توب — ارفع الملف الأصلي`;
    return {
      batchId: String(c.id), fileName: String(c.file_name), createdAt: String(c.created_at), status: String(c.status), shape,
      rows: c.rows, rowsWithSource: c.rows_with_source, rowsLinkedToRoll: c.rows_linked,
      rollsReferencingBatch: c.rolls_ref, rollsWithoutSourceRow: c.rolls_nolink, level, needsUpload, note,
    };
  });

  const confRes = await pool.query(
    `WITH u AS (
       SELECT i.name AS iname,
              regexp_replace(coalesce(nullif(btrim(i.supplier_code), ''), i.internal_code), '^.*::', '') AS icode,
              btrim(coalesce(nullif(btrim(c.name_ar), ''), c.name_tr)) AS cname, btrim(c.color_code) AS ccode, fr.id AS rid
       FROM fabric_rolls fr JOIN fabric_items i ON i.id = fr.item_id JOIN fabric_colors c ON c.id = fr.color_id
       WHERE fr.company_id = $1 AND coalesce(btrim(c.color_code), '') <> '' AND coalesce(btrim(coalesce(c.name_ar, c.name_tr)), '') <> ''
     )
     SELECT 'COLOR_MULTI_CODE' AS kind, min(iname) AS item_name, min(icode) AS item_code, min(cname) AS subject,
            array_agg(DISTINCT ccode) AS vals, count(*)::int AS rolls
     FROM u GROUP BY lower(btrim(iname)), lower(icode), lower(cname) HAVING count(DISTINCT lower(ccode)) > 1
     UNION ALL
     SELECT 'CODE_MULTI_COLOR', min(iname), min(icode), min(ccode), array_agg(DISTINCT cname), count(*)::int
     FROM u GROUP BY lower(btrim(iname)), lower(icode), lower(ccode) HAVING count(DISTINCT lower(cname)) > 1
     ORDER BY 6 DESC LIMIT 2000`,
    [companyId],
  );
  const conflictingClassifications = (confRes.rows as Array<Record<string, any>>).map((c) => ({
    kind: c.kind as 'COLOR_MULTI_CODE' | 'CODE_MULTI_COLOR', itemName: String(c.item_name), itemCode: String(c.item_code),
    subject: String(c.subject), values: (c.vals as string[]) ?? [], rolls: c.rolls,
  }));

  const dupRes = await pool.query(
    `SELECT min(i.name) AS name, min(regexp_replace(coalesce(nullif(btrim(i.supplier_code), ''), i.internal_code), '^.*::', '')) AS code,
            array_agg(i.id) AS ids,
            (SELECT count(*) FROM fabric_rolls fr WHERE fr.item_id = ANY(array_agg(i.id)))::int AS rolls
     FROM fabric_items i WHERE i.company_id = $1 AND i.is_active = true
     GROUP BY lower(btrim(i.name)), lower(regexp_replace(coalesce(nullif(btrim(i.supplier_code), ''), i.internal_code), '^.*::', ''))
     HAVING count(*) > 1 ORDER BY 4 DESC LIMIT 2000`,
    [companyId],
  );
  const duplicateItems = (dupRes.rows as Array<Record<string, any>>).map((d) => ({ name: String(d.name), code: String(d.code), itemIds: d.ids as string[], rolls: d.rolls }));

  notes.push('تقرير قراءة فقط: لم يُعدَّل أي توب أو تصنيف. الربط بين صف الملف والتوب يتم بمعرّف التوب المسجَّل وقت الاستيراد وليس بالطول.');
  notes.push('اختلاف الكمية المتبقية أو الحالة عن الأصل ليس خطأ استيراد (بيع/حجز/نقل/قص لاحق)؛ يُعرض كمعلومة فقط.');
  notes.push('الاستيرادات من فواتير المشتريات (تنسيق صفوف مختلف) غير مشمولة بعد.');

  return {
    generatedAt: new Date().toISOString(),
    readOnly: true,
    coverage,
    conflictingClassifications,
    duplicateItems,
    batches: [...batchRows.entries()].map(([batchId, b]) => ({
      batchId, fileName: b.fileName, createdAt: b.createdAt, status: b.status, rowCount: b.n,
      matchedUploadedFile: matchedFileByBatch.get(batchId) ?? null,
    })),
    summary,
    mergedItems: [...itemGroups.values()].filter((g) => g.foreignRolls > 0).sort((a, b) => b.foreignRolls - a.foreignRolls),
    mergedColors: [...colorGroups.values()].filter((g) => g.foreignRolls > 0).sort((a, b) => b.foreignRolls - a.foreignRolls),
    rows: out,
    notes,
  };
}
