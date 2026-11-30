/**
 * مدة الخدمة داخل شهر: من تاريخ التعيين إلى تاريخ انتهاء الخدمة (دالة صِرفة).
 * الاستحقاق الجزئي = الشامل ÷ 30 × أيام الخدمة (بحد أقصى الشامل)، والشهر الكامل = الشامل كما هو.
 * لا يُحتسب حضور خارج مدة الخدمة. تاريخ تعيين/انتهاء غير معروف = بلا تقييد من ذلك الطرف.
 */
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const valid = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

export function isWithinService(date: string, hireDate?: string | null, terminationDate?: string | null): boolean {
  const d = date.slice(0, 10);
  const h = valid(hireDate);
  const t = valid(terminationDate);
  if (h && d < h) return false;
  if (t && d > t) return false;
  return true;
}

export type MonthService = { daysInMonth: number; from: string; to: string; serviceDays: number; fullMonth: boolean };

export function serviceInMonth(year: number, month: number, hireDate?: string | null, terminationDate?: string | null): MonthService {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const last = iso(new Date(Date.UTC(year, month, 0)));
  const h = valid(hireDate);
  const t = valid(terminationDate);
  const from = h && h > first ? h : first;
  const to = t && t < last ? t : last;
  if (from > to) return { daysInMonth, from, to, serviceDays: 0, fullMonth: false };
  const serviceDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
  return { daysInMonth, from, to, serviceDays, fullMonth: serviceDays === daysInMonth };
}

/** استحقاق الشامل عن المدة: الشهر الكامل = الشامل، وإلا الشامل ÷ 30 × الأيام (لا يتجاوز الشامل). */
export function proratedComprehensive(comprehensive: number, svc: MonthService): number {
  const c = Number(comprehensive);
  if (!Number.isFinite(c) || c <= 0 || svc.serviceDays <= 0) return 0;
  if (svc.fullMonth) return round2(c);
  return round2(Math.min(c, (c / 30) * svc.serviceDays));
}
