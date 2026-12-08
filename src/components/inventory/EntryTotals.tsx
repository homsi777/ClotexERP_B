/** مجموع الأمتار والأوزان (والأتواب) المُدخلة في الجلسة الحالية — يظهر في شاشات الإدخال للمراجعة قبل الحفظ. */
export function EntryTotals({ rolls, meters, kg, label = 'مجموع ما أُدخل' }: { rolls: number; meters: number; kg: number; label?: string }) {
  if (rolls <= 0) return null;
  const f = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return (
    <div data-testid="entry-totals" dir="rtl" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-bold text-indigo-900">
      <span>{label}:</span>
      <span>{f(rolls)} توب</span>
      <span>{f(meters)} متر</span>
      <span>{f(kg)} كغ</span>
    </div>
  );
}
