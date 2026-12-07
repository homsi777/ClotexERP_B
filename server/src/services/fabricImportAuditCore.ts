/**
 * تدقيق هوية الأتواب المستوردة (قراءة فقط): يقارن «المصدر» (صف Excel كما حُفظ بسجل الاستيراد،
 * أو الملف المرفوع) بتصنيف التوب الحالي في المخزون.
 *
 * الهوية = اسم الخامة ← كود الخامة التجاري ← اسم اللون ← كود اللون.
 * لا يعتمد على الطول إطلاقاً: الربط بين الصف والتوب يتم بمعرّف created_roll_id المسجَّل وقت الاستيراد.
 * اختلاف الكمية المتبقية/الحالة بعد الاستيراد (بيع، حجز، نقل...) معلومة وليست خطأ استيراد.
 */

export type AuditIssue = 'ITEM_NAME' | 'ITEM_CODE' | 'COLOR_NAME' | 'COLOR_CODE';
export type AuditCategory =
  | 'MATCH'
  | 'WRONG_ITEM_NAME'
  | 'WRONG_ITEM_CODE'
  | 'WRONG_COLOR_NAME'
  | 'WRONG_COLOR_CODE'
  | 'MULTI'
  | 'FORMAT_ONLY'
  | 'UNDETERMINED';
export type AuditConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface AuditSource {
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

export interface AuditActual {
  itemName: string;
  internalCode: string;
  supplierCode: string;
  colorNameAr: string;
  colorNameTr: string;
  colorCode: string;
  supplierColorCode: string;
  lotNo: string;
}

export interface AuditVerdict {
  issues: AuditIssue[];
  category: AuditCategory;
  lotMismatch: boolean;
  reason: string;
}

/** توحيد النص للمقارنة: حالة الأحرف، المسافات، التطويل، وأشكال الألف/الياء/التاء المربوطة. */
export function normText(v: unknown): string {
  return String(v ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ـ/g, '')
    .replace(/[ً-ٟ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

/** الكود الداخلي القديم بصيغة «الاسم::الكود» يُقارن بجزئه الأخير. */
export function normCode(v: unknown): string {
  return normText(String(v ?? '').replace(/^.*::/, ''));
}

const ISSUE_LABEL: Record<AuditIssue, string> = {
  ITEM_NAME: 'اسم الخامة',
  ITEM_CODE: 'كود الخامة',
  COLOR_NAME: 'اسم اللون',
  COLOR_CODE: 'كود اللون',
};

export function classifyAuditRow(src: AuditSource, act: AuditActual): AuditVerdict {
  const issues: AuditIssue[] = [];

  if (normText(src.itemName) && normText(src.itemName) !== normText(act.itemName)) issues.push('ITEM_NAME');

  const srcCode = normCode(src.itemCode);
  if (srcCode) {
    const have = [act.supplierCode, act.internalCode].map(normCode).filter(Boolean);
    if (!have.includes(srcCode)) issues.push('ITEM_CODE');
  }

  const srcColor = normText(src.colorName || src.colorNameTr);
  if (srcColor && srcColor !== normText('غير محدد')) {
    const have = [act.colorNameAr, act.colorNameTr].map(normText).filter(Boolean);
    if (!have.includes(srcColor)) issues.push('COLOR_NAME');
  }

  const srcColorCode = normCode(src.colorCode);
  if (srcColorCode) {
    const have = [act.colorCode, act.supplierColorCode].map(normCode).filter(Boolean);
    if (!have.includes(srcColorCode)) issues.push('COLOR_CODE');
  }

  const lotMismatch = normText(src.lotNo) !== normText(act.lotNo) && Boolean(normText(src.lotNo));

  const fmt = (v: string) => normCode(v).replace(/[^a-z0-9؀-ۿ]/g, '');
  const codeFormatOnly = issues.length > 0 && issues.every((i) => {
    if (i === 'ITEM_CODE') return [act.supplierCode, act.internalCode].some((c) => fmt(c) && fmt(c) === fmt(src.itemCode));
    if (i === 'COLOR_CODE') return [act.colorCode, act.supplierColorCode].some((c) => fmt(c) && fmt(c) === fmt(src.colorCode));
    return false;
  });
  let category: AuditCategory;
  if (issues.length === 0) category = 'MATCH';
  else if (codeFormatOnly) category = 'FORMAT_ONLY';
  else if (issues.length > 1) category = 'MULTI';
  else if (issues[0] === 'ITEM_NAME') category = 'WRONG_ITEM_NAME';
  else if (issues[0] === 'ITEM_CODE') category = 'WRONG_ITEM_CODE';
  else if (issues[0] === 'COLOR_NAME') category = 'WRONG_COLOR_NAME';
  else category = 'WRONG_COLOR_CODE';

  const reason = issues.length
    ? `${codeFormatOnly ? 'اختلاف تنسيق فقط (ليس دليل تطابق) في: ' : 'اختلاف في: '}${issues.map((i) => ISSUE_LABEL[i]).join('، ')}`
    : lotMismatch ? 'التصنيف مطابق، واللوط يختلف عن الملف' : 'مطابق للمصدر';
  return { issues, category, lotMismatch, reason };
}

/** قيمة الكمية لمقارنة «الأصلية بالمصدر» مع «الحالية»؛ الفرق معلومة لا خطأ. */
export function qtyChanged(original: number, current: number): boolean {
  return Math.abs((Number(original) || 0) - (Number(current) || 0)) > 0.0005;
}

/** تطابق صف الملف المرفوع مع الصف المخزَّن بالسجل (للتحقق أن الملف هو نفسه المستورد). */
export function sameSourceRow(a: AuditSource, b: AuditSource): boolean {
  return normText(a.itemName) === normText(b.itemName)
    && normCode(a.itemCode) === normCode(b.itemCode)
    && normText(a.colorName || a.colorNameTr) === normText(b.colorName || b.colorNameTr)
    && normCode(a.colorCode) === normCode(b.colorCode)
    && !qtyChanged(a.quantity, b.quantity);
}
