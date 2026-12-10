import type { PoolClient } from 'pg';
import { operationalNodeSql } from '../utils/operationalNodeSql.js';
import { commercialItemCodeSql } from '../utils/commercialItemCode.js';
import { allocateNextColorNo, buildColorBarcodeCode, normalizeColorCode, validateColorCode } from './cartelaColorService.js';
import { resolveFabricClassificationWithClient } from './fabricClassificationService.js';

type Db = Pick<PoolClient, 'query'>;

/**
 * المرحلة 2 (كارتيلات): مصدر واحد لاقتراح وإضافة الألوان الفرعية.
 *  - شجرة التصنيفات (fabric_categories) = تعريف اللون وكوده وفعاليته. المخزون = الكميات فقط.
 *  - الكارتيلة المرتبطة: هوية الخامة من الصنف المرتبط. الخارجية غير المرتبطة: مطابقة دقيقة (اسم الخامة + كود الدسان) مع الشجرة.
 *  - لا يُنشأ مخزون ولا أتواب ولا حركات: فقط (إن لزم) صنف/لون رئيسي للتعريف عبر resolveFabricClassification.
 */

export type TreeColorCandidate = {
  /** معرّف عقدة اللون (المستوى 3) في الشجرة */
  categoryId: string;
  codeCategoryId: string;
  colorName: string;
  colorCode: string;
  source: 'STOCK' | 'TREE';
  stockRolls: number;
  stockMeters: number;
};

export type TreeColorBlocked = { categoryId: string; colorName: string; reason: 'NO_CODE' | 'MULTIPLE_CODES' | 'INVALID_CODE'; codes: string[] };

export type TreeColorSuggestions = {
  cartelaId: string;
  linked: boolean;
  /** هل للكارتيلة هوية خامة+دسان مطابقة تماماً لعقد بالشجرة */
  treeMatched: boolean;
  material: string;
  dsan: string;
  level1Id: string | null;
  level2Id: string | null;
  candidates: TreeColorCandidate[];
  blocked: TreeColorBlocked[];
  alreadyAdded: number;
};

export class TreeColorError extends Error {
  constructor(message: string, public code: 'NOT_FOUND' | 'VALIDATION' | 'CONFLICT') { super(message); }
}

const naturalCmp = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

type CartelaRow = { id: string; art_code: string; design_no: string; serial_no: string; fabric_item_id: string | null; item_name: string | null; item_code: string | null; item_stage: string | null };

async function loadCartela(db: Db, companyId: string, cartelaId: string, lock = false): Promise<CartelaRow> {
  const r = await db.query(
    `SELECT cl.id, cl.art_code, cl.design_no, cl.serial_no, cl.fabric_item_id, fi.name AS item_name, ${commercialItemCodeSql('fi')} AS item_code, fi.fabric_stage AS item_stage
       FROM cartela_labels cl LEFT JOIN fabric_items fi ON fi.id = cl.fabric_item_id AND fi.company_id = cl.company_id
      WHERE cl.id = $1 AND cl.company_id = $2${lock ? ' FOR UPDATE OF cl' : ''}`, [cartelaId, companyId]);
  if (!r.rows.length) throw new TreeColorError('الكارتيلة غير موجودة', 'NOT_FOUND');
  return r.rows[0] as CartelaRow;
}

/** هوية الخامة والدسان: المرتبطة من صنفها، وغير المرتبطة من بياناتها التجارية المحفوظة (مطابقة دقيقة معاً). */
function identityOf(c: CartelaRow): { material: string; dsan: string } {
  if (c.fabric_item_id) return { material: String(c.item_name ?? '').trim(), dsan: String(c.item_code ?? '').trim() };
  const art = String(c.art_code ?? '').trim(); const design = String(c.design_no ?? '').trim();
  return design ? { material: art, dsan: design } : { material: '', dsan: art };
}

async function matchTreeNodes(db: Db, companyId: string, material: string, dsan: string): Promise<{ l1: string; l2: string } | null> {
  if (!dsan) return null;
  const r = await db.query(
    `SELECT c1.id AS l1, c2.id AS l2
       FROM fabric_categories c2
       JOIN fabric_categories c1 ON c1.id = c2.parent_id AND c1.company_id = c2.company_id AND c1.parent_id IS NULL
      WHERE c2.company_id = $1 AND lower(btrim(c2.code)) = lower($2)
        AND ($3 = '' OR lower(btrim(c1.name)) = lower($3))
        AND (c1.is_active AND c1.name !~* '^(IMP|AUTO)-') AND (c2.is_active AND c2.code !~* '^(IMP|AUTO)-')
      ORDER BY c2.created_at LIMIT 2`, [companyId, dsan, material]);
  // أكثر من تطابق (دسان بلا اسم خامة محدد) ⇒ لا اقتراح تلقائي
  if (!r.rows.length || (!material && r.rows.length > 1)) return null;
  return { l1: r.rows[0].l1 as string, l2: r.rows[0].l2 as string };
}

export async function computeTreeColorSuggestions(db: Db, companyId: string, cartelaId: string, cartela?: CartelaRow): Promise<TreeColorSuggestions> {
  const c = cartela ?? await loadCartela(db, companyId, cartelaId);
  const { material, dsan } = identityOf(c);
  const base: TreeColorSuggestions = { cartelaId, linked: !!c.fabric_item_id, treeMatched: false, material, dsan, level1Id: null, level2Id: null, candidates: [], blocked: [], alreadyAdded: 0 };
  const hit = await matchTreeNodes(db, companyId, material, dsan);
  if (!hit) return base;
  base.treeMatched = true; base.level1Id = hit.l1; base.level2Id = hit.l2;

  // ألوان الشجرة الفعالة تشغيلياً (لا خامل/مؤرشف/تقني) تحت الخامة+الدسان، مع أكوادها الفعالة
  const nodes = await db.query(
    `SELECT c3.id AS l3, c3.name AS colour, c4.id AS l4, c4.code AS code
       FROM fabric_categories c3
       LEFT JOIN fabric_categories c4 ON c4.parent_id = c3.id AND c4.company_id = c3.company_id AND ${operationalNodeSql('c4')}
      WHERE c3.company_id = $1 AND c3.parent_id = $2 AND ${operationalNodeSql('c3')}
        AND (c3.fabric_stage IS NULL OR c3.fabric_stage = 'FINISHED')
      ORDER BY c3.name`, [companyId, hit.l2]);
  const byColour = new Map<string, { name: string; codes: { id: string; code: string }[] }>();
  for (const n of nodes.rows) {
    const e = byColour.get(n.l3) ?? { name: String(n.colour ?? '').trim(), codes: [] };
    if (n.l4 && String(n.code ?? '').trim()) e.codes.push({ id: n.l4 as string, code: String(n.code).trim() });
    byColour.set(n.l3 as string, e);
  }

  // ما أُضيف مسبقاً للكارتيلة (بكود اللون المطبَّع)
  const existing = await db.query(`SELECT color_code FROM cartela_label_colors WHERE cartela_label_id = $1 AND company_id = $2`, [cartelaId, companyId]);
  const added = new Set(existing.rows.map((r) => normalizeColorCode(String(r.color_code ?? ''))));

  // المخزون: كميات فقط (لا تعريف). مطابقة باسم الخامة + الدسان + اسم اللون + كود اللون
  const stock = await db.query(
    `SELECT btrim(fc.name_ar) AS colour, upper(btrim(coalesce(fc.color_code,''))) AS code, count(*)::int AS rolls, COALESCE(sum(r.length_m),0)::float AS meters
       FROM fabric_rolls r
       JOIN fabric_items fi ON fi.id = r.item_id AND fi.company_id = r.company_id
       JOIN fabric_colors fc ON fc.id = r.color_id
      WHERE r.company_id = $1 AND r.status IN ('AVAILABLE','RESERVED')
        AND lower(btrim(fi.name)) = lower($2) AND lower(${commercialItemCodeSql('fi')}) = lower($3)
      GROUP BY 1, 2`, [companyId, material || (await db.query('SELECT name FROM fabric_categories WHERE id=$1', [hit.l1])).rows[0]?.name || '', dsan]);
  const stockKey = (colour: string, code: string) => `${colour.toLowerCase()}|${normalizeColorCode(code)}`;
  const stockMap = new Map(stock.rows.map((s) => [stockKey(String(s.colour), String(s.code)), { rolls: Number(s.rolls), meters: Number(s.meters) }]));

  for (const [l3, e] of byColour) {
    if (!e.codes.length) { base.blocked.push({ categoryId: l3, colorName: e.name, reason: 'NO_CODE', codes: [] }); continue; }
    if (e.codes.length > 1) { base.blocked.push({ categoryId: l3, colorName: e.name, reason: 'MULTIPLE_CODES', codes: e.codes.map((k) => k.code) }); continue; }
    const k = e.codes[0];
    if (validateColorCode(k.code)) { base.blocked.push({ categoryId: l3, colorName: e.name, reason: 'INVALID_CODE', codes: [k.code] }); continue; }
    if (added.has(normalizeColorCode(k.code))) { base.alreadyAdded += 1; continue; }
    const st = stockMap.get(stockKey(e.name, k.code));
    base.candidates.push({ categoryId: l3, codeCategoryId: k.id, colorName: e.name, colorCode: k.code, source: st && st.rolls > 0 ? 'STOCK' : 'TREE', stockRolls: st?.rolls ?? 0, stockMeters: st?.meters ?? 0 });
  }
  base.candidates.sort((a, b) => naturalCmp(a.colorCode, b.colorCode));
  return base;
}

/** أعداد الألوان المتاحة لكل كارتيلة (للمكتبة والتنبيهات). */
export async function treeColorSummary(db: Db, companyId: string): Promise<Array<{ cartelaId: string; serialNo: string; title: string; material: string; dsan: string; linked: boolean; available: number; inStock: number; blocked: number }>> {
  const cartelas = await db.query(`SELECT id FROM cartela_labels WHERE company_id = $1 ORDER BY updated_at DESC LIMIT 1000`, [companyId]);
  const out = [];
  for (const row of cartelas.rows) {
    const c = await loadCartela(db, companyId, row.id as string);
    const s = await computeTreeColorSuggestions(db, companyId, c.id, c);
    const title = (await db.query('SELECT title FROM cartela_labels WHERE id=$1', [c.id])).rows[0]?.title ?? '';
    out.push({ cartelaId: c.id, serialNo: c.serial_no, title: String(title), material: s.material, dsan: s.dsan, linked: s.linked, available: s.candidates.length, inStock: s.candidates.filter((x) => x.source === 'STOCK').length, blocked: s.blocked.length });
  }
  return out;
}

export type AddTreeColorsResult = {
  created: { id: string; colorCode: string; colorName: string; barcodeCode: string }[];
  skipped: { colorCode: string; colorName: string; message: string }[];
};

/**
 * إضافة ألوان من الشجرة كألوان فرعية داخل الكارتيلة نفسها. تُقفل الكارتيلة (FOR UPDATE) فيتسلسل النقر المتكرر/عدة أجهزة،
 * ويُعاد حساب الاقتراحات داخل المعاملة فلا يُقبل لون غير فعّال أو مضاف مسبقاً أو غير مطابق (تحقق الخادم).
 * على المستدعي فتح المعاملة.
 */
export async function addTreeColorsToCartela(client: PoolClient, companyId: string, cartelaId: string, categoryIds: string[]): Promise<AddTreeColorsResult> {
  const c = await loadCartela(client, companyId, cartelaId, true);
  if (!c.serial_no.trim()) throw new TreeColorError('احفظ الكارتيلة برقم تسلسلي قبل إضافة ألوان', 'VALIDATION');
  const sug = await computeTreeColorSuggestions(client, companyId, cartelaId, c);
  if (!sug.treeMatched) throw new TreeColorError('لا يوجد تطابق مؤكد بين الكارتيلة وشجرة التصنيفات (الخامة + كود الدسان) — اربطيها أو عرّفي التصنيف أولاً', 'VALIDATION');
  const byId = new Map(sug.candidates.map((x) => [x.categoryId, x]));
  const out: AddTreeColorsResult = { created: [], skipped: [] };
  const stage = c.item_stage === 'RAW' || c.item_stage === 'FINISHED' ? c.item_stage : 'FINISHED';
  for (const id of [...new Set(categoryIds)]) {
    const cand = byId.get(id);
    if (!cand) { out.skipped.push({ colorCode: '', colorName: '', message: 'اللون غير متاح للإضافة (مضاف مسبقاً أو غير فعّال أو غير مطابق)' }); continue; }
    await client.query('SAVEPOINT tree_color');
    try {
      // اللون الرئيسي (تعريف فقط): يُوجَد أو يُنشأ ليظهر الاسم/الكود نفسه عند إدخال البضاعة. لا أتواب ولا مخزون.
      const resolved = await resolveFabricClassificationWithClient(client, {
        companyId, level1CategoryId: sug.level1Id!, level2CategoryId: sug.level2Id!, level3CategoryId: cand.categoryId, level4CategoryId: cand.codeCategoryId,
        widthCm: null, gsm: null, stage,
      });
      const colorCode = normalizeColorCode(cand.colorCode);
      const colorNo = await allocateNextColorNo(client, cartelaId);
      const barcodeCode = buildColorBarcodeCode(c.serial_no.trim(), colorCode);
      const ins = await client.query(
        `INSERT INTO cartela_label_colors (company_id, cartela_label_id, color_no, color_code, barcode_code, name_ar, name_tr, notes, image_url, fabric_color_id, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,'',NULL,NULL,$7,$3) RETURNING id`,
        [companyId, cartelaId, colorNo, colorCode, barcodeCode, cand.colorName, resolved.colorId]);
      await client.query('RELEASE SAVEPOINT tree_color');
      out.created.push({ id: ins.rows[0].id as string, colorCode, colorName: cand.colorName, barcodeCode });
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT tree_color');
      const code = (e as { code?: string }).code;
      out.skipped.push({ colorCode: cand.colorCode, colorName: cand.colorName, message: code === '23505' ? 'كود اللون أو الباركود مستخدم مسبقاً' : e instanceof Error ? e.message : 'تعذّرت الإضافة' });
    }
  }
  return out;
}

/**
 * ربط كارتيلة خارجية غير مرتبطة بالخامة/الدسان المطابقين تماماً في الشجرة (حتى بلا مخزون): يُوجَد/يُنشأ الصنف الرئيسي للتعريف فقط.
 * لا يمسّ الرقم التسلسلي ولا ألوانها ولا باركوداتها المحفوظة.
 */
export async function linkCartelaToTree(client: PoolClient, companyId: string, cartelaId: string): Promise<{ itemId: string; alreadyLinked: boolean }> {
  const c = await loadCartela(client, companyId, cartelaId, true);
  if (c.fabric_item_id) return { itemId: c.fabric_item_id, alreadyLinked: true };
  const sug = await computeTreeColorSuggestions(client, companyId, cartelaId, c);
  if (!sug.treeMatched || !sug.level1Id || !sug.level2Id) throw new TreeColorError('لا يوجد تطابق مؤكد (الخامة + كود الدسان) في شجرة التصنيفات — لن يُربط تلقائياً', 'VALIDATION');
  const resolved = await resolveFabricClassificationWithClient(client, { companyId, level1CategoryId: sug.level1Id, level2CategoryId: sug.level2Id, level3CategoryId: '', level4CategoryId: '', widthCm: null, gsm: null, stage: 'FINISHED' });
  await client.query(`UPDATE cartela_labels SET fabric_item_id = $3, updated_at = now() WHERE id = $1 AND company_id = $2 AND fabric_item_id IS NULL`, [cartelaId, companyId, resolved.itemId]);
  return { itemId: resolved.itemId, alreadyLinked: false };
}
