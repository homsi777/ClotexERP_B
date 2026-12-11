const p2 = (n: number) => String(n).padStart(2, '0');
/** يعرض التاريخ بصيغة يوم/شهر/سنة (قرار بشير 2026-12-11). التخزين الداخلي يبقى ISO. */
export function dmy(v: unknown): string {
  if (v == null || v === '') return '';
  if (typeof v === 'string') { const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[3]}/${m[2]}/${m[1]}`; }
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? '' : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
}
