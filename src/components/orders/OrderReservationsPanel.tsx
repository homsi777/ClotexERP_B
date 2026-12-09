import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { orderSummary, STATUS_COLOR, STATUS_LABEL, type OrderSummary } from '../../lib/api/stockReservationsApi';

const n2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** حجوزات البضاعة المرتبطة بالأوردر: المطلوب/المحجوز/المباع/المتبقي + أرقام الحجوزات وفواتيرها. صامتة إن لم تتوفر الصلاحية. */
export function OrderReservationsPanel({ orderId }: { orderId: string }) {
  const [s, setS] = useState<OrderSummary | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { let alive = true; void orderSummary(orderId).then((r) => { if (alive) setS(r); }).catch(() => { if (alive) setS(null); }); return () => { alive = false; }; }, [orderId]);
  if (!s) return null;
  const unit = (v: { meters: number; kg: number }) => `${n2(v.meters)} م${v.kg ? ` + ${n2(v.kg)} كجم` : ''}`;
  return (
    <section className="border-b bg-white px-4 py-2 text-xs" dir="rtl">
      <button type="button" className="font-bold text-violet-800" onClick={() => setOpen((o) => !o)}>
        حجوزات البضاعة ({s.reservations.length}) — المطلوب {unit(s.ordered)} · المحجوز {unit(s.reserved)} · المتبقي {unit(s.remaining)} {open ? '▲' : '▼'}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <div className="bg-slate-50 rounded p-1.5">المطلوب: <b>{unit(s.ordered)}</b></div>
            <div className="bg-violet-50 rounded p-1.5">المحجوزة: <b>{unit(s.reserved)}</b></div>
            <div className="bg-emerald-50 rounded p-1.5">المحولة إلى بيع: <b>{unit(s.sold)}</b></div>
            <div className="bg-amber-50 rounded p-1.5">المتبقي للتجهيز: <b>{unit(s.remaining)}</b></div>
          </div>
          {(s.over.meters || s.over.kg) && <p className="text-rose-700 font-bold">تنبيه: الكمية المحجوزة والمباعة تتجاوز المطلوب في الأوردر.</p>}
          <div className="flex flex-wrap gap-1.5 items-center">
            {s.reservations.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1 border rounded px-1.5 py-0.5">
                <Link className="font-mono font-bold text-indigo-700" to={`/inventory/reservations?open=${r.id}`}>{r.reservationNo}</Link>
                <span className={`px-1 rounded ${STATUS_COLOR[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                {r.salesInvoiceId && <Link className="text-indigo-700" to={`/invoices/sales/${r.salesInvoiceId}/edit`}>{r.invoiceNo}</Link>}
              </span>))}
            {!s.reservations.length && <span className="text-slate-400">لا حجوزات لهذا الأوردر بعد</span>}
            <Link className="px-2 py-0.5 rounded bg-violet-700 text-white font-bold" to={`/inventory/reservations?new=1&orderId=${orderId}&customerId=${s.order.customer_id}`}>+ حجز جديد لهذا الأوردر</Link>
          </div>
        </div>
      )}
    </section>
  );
}
