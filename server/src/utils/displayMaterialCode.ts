const GENERATED_CODE_PREFIX_RE = /^(IMP|AUTO)-/i;

/** كود الخامة للعرض — لا يعرض الرموز التي يولّدها النظام (IMP-… / AUTO-…) ويُفضّل كود المورد؛ فارغ إن لم يوجد كود حقيقي. */
export function displayMaterialCode(input: {
  internalCode?: string | null;
  supplierCode?: string | null;
}): string {
  const rawInternal = String(input.internalCode ?? '').trim();
  // «اسم الخامة::الكود» (ترميز الاستيراد) → الكود وحده
  const internal = rawInternal.includes('::') ? rawInternal.slice(rawInternal.lastIndexOf('::') + 2).trim() : rawInternal;
  const supplier = String(input.supplierCode ?? '').trim();
  if (supplier && internal.startsWith(`${supplier}-`) && /^[0-9a-f]{12}$/i.test(internal.slice(supplier.length + 1))) return supplier;
  if (internal && !GENERATED_CODE_PREFIX_RE.test(internal)) return internal;
  return supplier;
}

/**
 * نفس القاعدة كتعبير SQL لتقارير الخادم/التصديرات: الرمز المولَّد (IMP-… / AUTO-… أو كود مورد + لاحقة معرّف)
 * يُستبدل بكود المورد، وإن لم يوجد فارغ. يُستخدم للعرض فقط (لا للربط أو التجميع بالمعرّف).
 */
export function itemCodeDisplaySql(alias = 'fi'): string {
  const i = `COALESCE(${alias}.internal_code, '')`;
  const sp = `COALESCE(${alias}.supplier_code, '')`;
  return `(CASE
    WHEN ${sp} <> '' AND left(${i}, length(${sp}) + 1) = ${sp} || '-' AND substr(${i}, length(${sp}) + 2) ~* '^[0-9a-f]{12}$' THEN ${sp}
    WHEN ${i} ~* '^(IMP|AUTO)-' THEN ${sp}
    ELSE regexp_replace(${i}, '^.*::', '') END)`;
}
