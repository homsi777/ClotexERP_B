/**
 * كود الدسان التجاري للخامة — مصدر واحد للخادم (يطابق commercialItemCode بالواجهة).
 * الكود التجاري = supplier_code المُعرَّف بشجرة التصنيفات؛ وعند غيابه يُستخرج من internal_code
 * دون البادئات/المعرفات التقنية (IMP-… / IMP-AUTO-… / اسم::كود / لاحقة -RAW/-FIN). لا يُعرض internal_code الخام أبداً.
 */
export function commercialItemCode(internalCode?: string | null, supplierCode?: string | null): string {
  const sup = String(supplierCode ?? '').trim();
  if (sup) return sup;
  const internal = String(internalCode ?? '').trim().replace(/-(RAW|FIN)\d*$/i, '');
  if (!internal || /^IMP-AUTO-/i.test(internal) || /^AUTO-/i.test(internal)) return '';
  if (/^IMP-/i.test(internal)) { const m = /^IMP-.+-([^-]+)$/i.exec(internal); return m ? m[1].trim() : ''; }
  const i = internal.lastIndexOf('::');
  return (i >= 0 ? internal.slice(i + 2) : internal).trim();
}

/** نفس المنطق كتعبير SQL (alias = اسم جدول fabric_items). */
export const commercialItemCodeSql = (alias = 'fi') => `COALESCE(NULLIF(btrim(${alias}.supplier_code), ''), NULLIF(CASE
  WHEN regexp_replace(${alias}.internal_code, '-(RAW|FIN)[0-9]*$', '') ~* '^(IMP-AUTO-|AUTO-)' THEN ''
  WHEN regexp_replace(${alias}.internal_code, '-(RAW|FIN)[0-9]*$', '') ~* '^IMP-.+-[^-]+$' THEN regexp_replace(regexp_replace(${alias}.internal_code, '-(RAW|FIN)[0-9]*$', ''), '^.*-', '')
  WHEN ${alias}.internal_code LIKE '%::%' THEN split_part(${alias}.internal_code, '::', 2)
  ELSE regexp_replace(${alias}.internal_code, '-(RAW|FIN)[0-9]*$', '') END, ''), '')`;
