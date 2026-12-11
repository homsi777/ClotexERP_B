/** عرض التواريخ في كل المشروع بصيغة «يوم/شهر/سنة» (dd/mm/yyyy) بأرقام لاتينية — لا يتبع لغة المتصفح ولا التقويم الهجري. دوال صِرفة. */
const p2 = (n: number) => String(n).padStart(2, '0');

/** تاريخ فقط. «yyyy-mm-dd» يُحوَّل نصياً بلا إزاحة منطقة زمنية؛ Date/طابع زمني كامل يُعرض بالتوقيت المحلي. */
export function fmtDate(v: string | number | Date | null | undefined): string {
  if (v == null || v === '') return '';
  if (typeof v === 'string') {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  }
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** تاريخ ووقت: dd/mm/yyyy HH:mm (24 ساعة). */
export function fmtDateTime(v: string | number | Date | null | undefined): string {
  if (v == null || v === '') return '';
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${fmtDate(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
