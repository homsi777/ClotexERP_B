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
    };
  });
  const cmp = (a: string, b: string) => a.localeCompare(b, 'ar', { numeric: true, sensitivity: 'base' });
  rows.sort((a, b) => cmp(a.materialName, b.materialName) || cmp(a.dsan, b.dsan) || cmp(a.colorName, b.colorName) || cmp(a.colorCode, b.colorCode) || cmp(a.barcode, b.barcode));
  rows.forEach((r, i) => { r.seq = i + 1; });
  return rows;
}

export interface RollTotals { rolls: number; meters: number; kg: number }
const add = (t: RollTotals, r: RollDisplayRow): RollTotals => ({ rolls: t.rolls + 1, meters: t.meters + r.meters, kg: t.kg + r.kg });
const zero = (): RollTotals => ({ rolls: 0, meters: 0, kg: 0 });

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
