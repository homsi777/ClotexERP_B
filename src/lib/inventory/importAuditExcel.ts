import type { AuditCategory, AuditReport } from '../api/importAuditApi';

export const AUDIT_CATEGORY_LABEL: Record<AuditCategory, string> = {
  MATCH: 'مطابق للمصدر',
  WRONG_ITEM_NAME: 'اسم خامة خاطئ',
  WRONG_ITEM_CODE: 'كود خامة خاطئ',
  WRONG_COLOR_NAME: 'اسم لون خاطئ',
  WRONG_COLOR_CODE: 'كود لون خاطئ',
  MULTI: 'أكثر من مشكلة',
  FORMAT_ONLY: 'اختلاف تنسيق فقط',
  UNDETERMINED: 'تعذر تحديد المصدر',
};
export const AUDIT_CONF_LABEL = { HIGH: 'عالية', MEDIUM: 'متوسطة', LOW: 'منخفضة' } as const;

type XlsxLike = {
  utils: {
    book_new(): unknown;
    aoa_to_sheet(a: unknown[][]): unknown;
    json_to_sheet(a: Array<Record<string, unknown>>): unknown;
    book_append_sheet(wb: unknown, ws: unknown, name: string): void;
  };
};

/** يبني مصنف Excel لتقرير التدقيق (مشترك بين الواجهة وأداة سطر الأوامر). */
export function buildAuditWorkbook(XLSX: XlsxLike, report: AuditReport): unknown {
  const wb = XLSX.utils.book_new();
  const s = report.summary;
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['البند', 'العدد', 'ملاحظة'],
    ['الأتواب المدقَّقة (بلا تكرار)', s.auditedRolls, ''],
    ['مطابقة للمصدر', s.matched, ''],
    ['الأتواب غير المطابقة (بلا تكرار)', s.affectedRolls, 'المجموع الدقيق للمتأثر = مجموع العدّادات الحصرية أدناه'],
    ['  اسم خامة خاطئ فقط', s.exclusive.itemNameOnly, 'حصري'],
    ['  كود خامة خاطئ فقط', s.exclusive.itemCodeOnly, 'حصري'],
    ['  اسم لون خاطئ فقط', s.exclusive.colorNameOnly, 'حصري'],
    ['  كود لون خاطئ فقط', s.exclusive.colorCodeOnly, 'حصري'],
    ['  أكثر من مشكلة', s.exclusive.multiIssue, 'حصري'],
    ['تعذر تحديد المصدر', s.undetermined, 'لا تدخل في المتأثر'],
    ['— عدّادات تفصيلية متداخلة (توب بمشكلتين يُحتسب في كل منهما) —', '', ''],
    ['أخطاء أسماء الخامات', s.wrongItemName, 'متداخل'],
    ['أخطاء أكواد الخامات', s.wrongItemCode, 'متداخل'],
    ['أخطاء أسماء الألوان', s.wrongColorName, 'متداخل'],
    ['أخطاء أكواد الألوان', s.wrongColorCode, 'متداخل'],
    ['اللوط مختلف (معلومة)', s.lotMismatch, ''],
    ['كمية تغيّرت بعد الاستيراد (معلومة، ليست خطأ)', s.qtyChangedSinceImport, ''],
    ['عليها حركات لاحقة (معلومة)', s.withLaterMovements, ''],
    ['الملف المرفوع يخالف سجل الاستيراد', s.uploadedFileMismatch, ''],
    ['توب مرتبط بأكثر من صف مصدر', s.duplicateRollLinks, ''],
    ['خامات دُمجت خطأً (مجموعات)', report.mergedItems.length, ''],
    ['تعارضات ألوان/أكواد قائمة بالمخزون', report.conflictingClassifications.length, ''],
    ['خامات مكررة (اسم+كود)', report.duplicateItems.length, ''],
    [], ['تاريخ التقرير', report.generatedAt], [], ...report.notes.map((n) => [n]),
  ]), 'ملخص');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.rows.filter((r) => r.category !== 'MATCH').map((r) => ({
    'الباركود': r.barcode, 'ملف الاستيراد': r.fileName, 'رقم الصف': r.rowNo || '', 'النتيجة': AUDIT_CATEGORY_LABEL[r.category],
    'الخامة الحالية': r.current.itemName, 'كود الخامة الحالي': r.current.itemCode,
    'اللون الحالي': r.current.colorName, 'كود اللون الحالي': r.current.colorCode, 'اللوط الحالي': r.current.lotNo,
    'الخامة الصحيحة': r.expected.itemName, 'كود الخامة الصحيح': r.expected.itemCode,
    'اللون الصحيح': r.expected.colorName, 'كود اللون الصحيح': r.expected.colorCode, 'اللوط الصحيح': r.expected.lotNo,
    'الكمية الأصلية': r.qtyOriginal, 'الكمية الحالية': r.qtyCurrent ?? '', 'الوحدة': r.expected.unit,
    'حالة التوب': r.rollStatus ?? '', 'المستودع': r.warehouse ?? '', 'حركات لاحقة': r.laterMovements,
    'السبب': r.reason, 'الموثوقية': AUDIT_CONF_LABEL[r.confidence], 'المصدر': r.source === 'FILE' ? 'ملف مرفوع + سجل' : 'سجل الاستيراد',
  }))), 'الأتواب');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.coverage.map((c) => ({
    'ملف الدفعة': c.fileName, 'تاريخ': c.createdAt, 'الحالة': c.status, 'نوع السجل': c.shape,
    'صفوف': c.rows, 'صفوف بمصدر': c.rowsWithSource, 'صفوف مرتبطة بتوب': c.rowsLinkedToRoll,
    'أتواب تشير للدفعة': c.rollsReferencingBatch, 'أتواب بلا صف مصدر': c.rollsWithoutSourceRow,
    'مستوى التغطية': c.level, 'يحتاج رفع الملف الأصلي': c.needsUpload ? 'نعم' : 'لا', 'ملاحظة': c.note,
  }))), 'تغطية الدفعات');

  const merged: Array<Record<string, string | number>> = [];
  for (const g of report.mergedItems) for (const f of g.foreign) merged.push({
    'الخامة الحالية': g.itemName, 'الكود': g.itemCode, 'أتواب صحيحة': g.correctRolls,
    'الخامة الصحيحة للأتواب الأجنبية': f.expectedItemName, 'كودها': f.expectedItemCode, 'عدد الأتواب': f.rolls,
    'أمتار': f.meters, 'كيلو': f.kg, 'الوجهة موجودة': f.targetItemId ? 'نعم' : 'لا (تحتاج إنشاء)',
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(merged), 'خامات مدمجة خطأ');

  const colors: Array<Record<string, string | number>> = [];
  for (const g of report.mergedColors) for (const f of g.foreign) colors.push({
    'اللون الحالي': g.colorName, 'كوده': g.colorCode, 'أتواب صحيحة': g.correctRolls,
    'اللون الصحيح': f.expectedColorName, 'كوده الصحيح': f.expectedColorCode, 'عدد الأتواب': f.rolls,
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(colors), 'ألوان مدمجة خطأ');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.conflictingClassifications.map((c) => ({
    'الخامة': c.itemName, 'الكود': c.itemCode,
    'نوع التعارض': c.kind === 'COLOR_MULTI_CODE' ? 'لون بأكثر من كود' : 'كود لون لأكثر من لون',
    'العنصر': c.subject, 'القيم المتعارضة': c.values.join(' | '), 'عدد الأتواب': c.rolls,
  }))), 'تعارضات قائمة');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.duplicateItems.map((d) => ({
    'الخامة': d.name, 'الكود': d.code, 'عدد التعريفات': d.itemIds.length, 'عدد الأتواب': d.rolls,
  }))), 'خامات مكررة');
  return wb;
}
