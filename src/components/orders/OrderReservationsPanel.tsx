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
          {s.perLine.length > 0 && (
            <table className="w-full border text-[11px]" data-testid="order-line-reservations">
              <thead className="bg-slate-100"><tr><th className="p-1">#</th><th>الخامة</th><th>اللون</th><th>المطلوب</th><th>المحجوز (أتواب)</th><th>المباع</th><th>المتبقي</th></tr></thead>
              <tbody>{s.perLine.map((l) => (
                <tr key={l.id} className="border-t"><td className="p-1 text-center">{l.lineNo}</td><td>{l.materialName} {l.dsam}</td><td>{l.colorName} {l.colorCode}</td>
                  <td className="font-mono">{n2(l.ordered)} {l.unit === 'kg' ? 'كجم' : 'م'}</td><td className="font-mono">{n2(l.reserved)} ({l.reservedRolls})</td><td className="font-mono">{n2(l.sold)}</td>
                  <td className={`font-mono font-bold ${l.remaining > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{n2(l.remaining)}</td></tr>))}</tbody>
            </table>)}
          {s.unassigned.rolls > 0 && <p className="text-amber-700">{s.unassigned.rolls} توب محجوز غير مرتبط بسطر معيّن (لا يطابق خامة/لون أي سطر) — اربطه من شاشة الحجز.</p>}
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
