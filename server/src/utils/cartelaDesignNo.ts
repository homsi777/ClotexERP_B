/**
 * DESIGN NO على الكارتيلة = كود الدسان وحده. أكواد الخامات الداخلية قد تأتي بصيغ يولّدها النظام
 * (IMP-<اسم>-<كود> أو <اسم>::<كود> أو IMP-AUTO-…) فلا تُخزَّن كما هي أبداً.
 */
export function cleanCartelaDesignNo(raw: string | null | undefined): string {
  let v = String(raw ?? '').trim();
  if (!v) return '';
  if (/^(IMP|AUTO)-AUTO-|^AUTO-/i.test(v)) return '';
  const i = v.lastIndexOf('::');
  if (i >= 0) v = v.slice(i + 2).trim();
  const imp = /^IMP-.+-([^-]+)$/i.exec(v);
  if (imp) v = imp[1].trim();
  return v;
}
