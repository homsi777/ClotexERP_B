/**
 * تعريف موحّد لعرض التوب (مصدر واحد لكل الشاشات/المطبوعات/التصدير): اسم الخامة، كود الدسان التجاري فقط،
 * كود اللون، اسم اللون، المتر، الكيلو، رقم التوب بالتسلسل، الباركود، اللوط.
 * لا يجوز لأي قسم جديد كتابة منطق مستقل لجلب هذه الحقول أو ترتيب أعمدتها — يستعمل هذه الوحدة.
 *
 * مصدر البيانات: الخادم يعيد dsam = كود الدسان التجاري (SQL مشترك commercialItemCodeSql). وهنا شبكة أمان إضافية:
 * أي معرّف داخلي (IMP-/AUTO-/RAW/FIN) يصل بالخطأ لا يُعرض كأنه كود تجاري، ولا يُخترع كود عند غيابه.
 */
import { commercialItemCode } from '../importDisplay';
import type { ReservationDetail } from '../api/stockReservationsApi';

export interface RollDisplayRow {
  rollId: string;
  seq: number;
  materialName: string;
  dsan: string;
  colorCode: string;
  colorName: string;
  meters: number;
  kg: number;
  barcode: string;
  lot: string;
  rollNo: string;
  sold: boolean;
  /** وحدة التعامل: توب الوزن يُباع/يُسلَّم بالكيلو؛ توب المتر بالمتر (وزنه الفعلي معلومة إضافية). */
  basis: 'LENGTH' | 'WEIGHT';
}

/** الأعمدة بترتيبها من اليمين لليسار (أول عمود = أقصى اليمين في العرض العربي). */
export const ROLL_COLUMNS = [
  { key: 'materialName', label: 'اسم الخامة' },
  { key: 'dsan', label: 'كود الدسان' },
  { key: 'colorCode', label: 'كود اللون' },
  { key: 'colorName', label: 'اسم اللون' },
  { key: 'meters', label: 'المتر' },
  { key: 'kg', label: 'الكيلو' },
  { key: 'seq', label: 'رقم التوب' },
  { key: 'barcode', label: 'الباركود' },
  { key: 'lot', label: 'رقم اللوط' },
] as const;
export type RollColumnKey = (typeof ROLL_COLUMNS)[number]['key'];

/** كود الدسان التجاري فقط (يُرجع '' بدل اختراع كود، ولا يُظهر IMP/AUTO/RAW). */
export function commercialDsan(raw: string | null | undefined): string {
  const v = String(raw ?? '').trim().replace(/-(RAW|FIN)\d*$/i, '');
  if (!v) return '';
  return commercialItemCode({ internal_code: v, supplier_code: null });
}

/** كود الدسان التجاري من الحقلين (supplier أولاً ثم المستخرج من الداخلي) — نفس قاعدة الخادم. */
export function commercialDsanFrom(internal: string | null | undefined, supplier: string | null | undefined): string {
  const clean = (v: string | null | undefined) => String(v ?? '').trim().replace(/-(RAW|FIN)\d*$/i, '');
  return commercialItemCode({ internal_code: clean(internal), supplier_code: String(supplier ?? '').trim() || null });
}

/** ترتيب موحّد (خامة ← دسان ← لون ← باركود) وترقيم تسلسلي 1..N داخل المستند. */
export function numberRollRows(rows: Array<Omit<RollDisplayRow, 'seq'> & { seq?: number }>): RollDisplayRow[] {
  const cmp = (a: string, b: string) => a.localeCompare(b, 'ar', { numeric: true, sensitivity: 'base' });
  const out = rows.map((r) => ({ ...r, seq: 0 })) as RollDisplayRow[];
  out.sort((a, b) => cmp(a.materialName, b.materialName) || cmp(a.dsan, b.dsan) || cmp(a.colorName, b.colorName) || cmp(a.colorCode, b.colorCode) || cmp(a.barcode, b.barcode));
  out.forEach((r, i) => { r.seq = i + 1; });
  return out;
}

type ReservationRollLike = ReservationDetail['rolls'][number];

/** صفوف عرض موحّدة من أتواب حجز، مرتبة (خامة ← دسان ← لون ← باركود) ومرقّمة تسلسلياً 1..N. */
export function rollDisplayRowsFromReservation(rolls: ReservationRollLike[]): RollDisplayRow[] {
  const rows = rolls.filter((r) => !r.removed).map((r) => {
    const weight = r.entryBasis === 'WEIGHT';
    return {
      rollId: r.rollId,
      seq: 0,
      materialName: r.materialName ?? '',
      dsan: commercialDsan(r.dsam),
      colorCode: r.colorCode ?? '',
      colorName: r.colorName ?? '',
      meters: weight ? 0 : Number(r.lengthM) || 0,
      // نفس قاعدة فاتورة البيع: توب الوزن = وزنه بالكيلو (بلا أمتار)، وتوب المتر = طوله وبجانبه وزنه إن عُرف
      kg: weight ? Number(r.weightKg ?? r.lengthM) || 0 : Number(r.weightKg) || 0,
      barcode: r.barcode,
      lot: r.lot ?? '',
      rollNo: r.rollNo ?? '',
      sold: r.sold,
      basis: (weight ? 'WEIGHT' : 'LENGTH') as 'LENGTH' | 'WEIGHT',
    };
  });
  return numberRollRows(rows);
}

/**
 * الإجماليات بأسمائها الصحيحة ولا تُخلط:
 *  meters  = إجمالي الأمتار (أتواب المتر فقط)
 *  kg      = إجمالي الوزن الفعلي لكل الأتواب (متر وكيلو)
 *  kgUnit  = الكمية المعتمدة بوحدة الكيلو (أتواب الوزن فقط) — هي جزء من kg لا تُجمع معه ثانية
 */
export interface RollTotals { rolls: number; meters: number; kg: number; kgUnit: number }
const add = (t: RollTotals, r: RollDisplayRow): RollTotals => ({ rolls: t.rolls + 1, meters: t.meters + r.meters, kg: t.kg + r.kg, kgUnit: t.kgUnit + (r.basis === 'WEIGHT' ? r.kg : 0) });
const zero = (): RollTotals => ({ rolls: 0, meters: 0, kg: 0, kgUnit: 0 });
export const emptyRollTotals = zero;
export const addRollToTotals = add;

export interface RollColorGroup { key: string; row: RollDisplayRow; rows: RollDisplayRow[]; totals: RollTotals }
export interface RollMaterialGroup { key: string; materialName: string; dsan: string; colors: RollColorGroup[]; totals: RollTotals }

/** تجميع الإجماليات: لكل لون، لكل (خامة+دسان)، والإجمالي العام. الصفوف المدخلة يجب أن تكون مرتبة كما تُنتجه الدالة أعلاه. */
export function groupRollRows(rows: RollDisplayRow[]): { materials: RollMaterialGroup[]; grand: RollTotals } {
  const materials: RollMaterialGroup[] = [];
  let grand = zero();
  for (const r of rows) {
    const mKey = `${r.materialName}\u0001${r.dsan}`;
    let m = materials.find((x) => x.key === mKey);
    if (!m) { m = { key: mKey, materialName: r.materialName, dsan: r.dsan, colors: [], totals: zero() }; materials.push(m); }
    const cKey = `${r.colorName}\u0001${r.colorCode}`;
    let c = m.colors.find((x) => x.key === cKey);
    if (!c) { c = { key: cKey, row: r, rows: [], totals: zero() }; m.colors.push(c); }
    c.rows.push(r); c.totals = add(c.totals, r); m.totals = add(m.totals, r); grand = add(grand, r);
  }
  return { materials, grand };
}

export const cellValue = (r: RollDisplayRow, key: RollColumnKey): string | number => {
  switch (key) {
    case 'meters': return r.meters;
    case 'kg': return r.kg;
    case 'seq': return r.seq;
    default: return r[key];
  }
};
