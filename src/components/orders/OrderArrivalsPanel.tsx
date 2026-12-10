import React, { useEffect, useState } from 'react';
import { useToast } from '../NonBlockingToast';
import { PRIORITY_LABELS, fetchOrderArrivals, type ArrivalGroup, type TrackingPriority } from '../../lib/api/orderTrackingApi';

const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US');

/** بضاعة جاهزة غير محجوزة مطابقة (بالأكواد) لبنود مفتوحة. التوزيع المقترح للمعلومة فقط — الحجز يتم من شاشة الحجوزات. */
export const OrderArrivalsPanel: React.FC<{ onOpenOrder: (id: string) => void }> = ({ onOpenOrder }) => {
  const { showToast } = useToast();
  const [groups, setGroups] = useState<ArrivalGroup[] | null>(null);
  const [days, setDays] = useState(7);
  useEffect(() => {
    let stale = false;
    setGroups(null);
    void fetchOrderArrivals(days).then((g) => { if (!stale) setGroups(g); }).catch((e) => showToast({ type: 'error', message: e instanceof Error ? e.message : 'تعذر التحميل' }));
    return () => { stale = true; };
  }, [days, showToast]);
  return (
    <div className="space-y-3" dir="rtl" data-testid="order-arrivals">
      <div className="flex items-center gap-2 text-sm">
        <span>اعتبر «جديداً» ما دخل خلال</span>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-lg border px-2 py-1">{[3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} أيام</option>)}</select>
        <span className="text-xs text-slate-500">المطابقة بكود الدسان وكود اللون، لا بالاسم وحده. لا يتم أي حجز تلقائي.</span>
      </div>
      {!groups && <div className="text-sm text-slate-500">جارٍ التحميل…</div>}
      {groups?.length === 0 && <div className="rounded-xl border bg-white p-8 text-center text-slate-400">لا توجد بضاعة جاهزة مطابقة لبنود تحتاج تأميناً</div>}
      {groups?.map((g) => (
        <div key={g.key} className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <b>{g.materialName}</b><span className="text-slate-500">{g.designCode || '—'}</span><span>{g.colorName} {g.colorCode && <span className="text-xs text-slate-400">({g.colorCode})</span>}</span>
            <span className="mr-auto text-sm">متاح <b>{fmt(g.availableQty)}</b> ({g.availableRolls} توب) · جديد <b className={g.newRolls ? 'text-emerald-700' : ''}>{fmt(g.newQty)}</b> ({g.newRolls}) · مطلوب تأمينه <b>{fmt(g.needQty)}</b></span>
          </div>
          <table className="w-full text-xs"><thead className="text-slate-500"><tr><th className="text-right">الطلبية</th><th className="text-right">العميل</th><th className="text-right">الأولوية</th><th className="text-right">موعد التسليم</th><th className="text-right">المتبقي للتأمين</th><th className="text-right">المقترح</th></tr></thead>
            <tbody>{g.lines.map((l) => (
              <tr key={l.lineId} className="border-t"><td><button type="button" className="text-indigo-700 underline" onClick={() => onOpenOrder(l.orderId)}>{l.orderNo}</button></td><td>{l.customerName}</td>
                <td>{PRIORITY_LABELS[l.priority as TrackingPriority] ?? l.priority}</td><td>{l.agreedDeliveryDate ?? '—'}</td><td>{fmt(l.remainingSupply)}</td><td className="font-bold">{fmt(l.suggested)}</td></tr>))}</tbody></table>
        </div>))}
    </div>
  );
};
