import React, { useEffect, useState } from 'react';
import { fmtDate } from '../../lib/dateFormat';
import { useParams } from 'react-router-dom';
import { apiFetch } from '../../lib/api/client';
import { STAGE_LABELS, type TrackingStage } from '../../lib/api/orderTrackingApi';
import { isTr, tx } from '../../lib/orders/orderI18n';

interface PublicLine { materialName?: string; designCode?: string; colorName?: string; colorCode?: string; unit: 'meter' | 'yard' | 'kg'; ordered?: number; ready?: number; delivered?: number; remainingDelivery?: number; unitPrice?: number; lineTotal?: number | null; stage?: TrackingStage; agreedDeliveryDate: string | null; expectedReadyDate: string | null }
interface PublicOrder { orderNo?: string; customerName?: string | null; currency?: string | null; grandTotal?: number; fields?: Record<string, boolean>; orderDate: string; expiresAt: string; lines: PublicLine[] }
const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US');

/** صفحة عامة لحالة الطلبية (قراءة فقط) — بلا أسعار ولا بيانات عميل. */
export default function PublicOrderStatus() {
  const { token = '' } = useParams<{ token: string }>();
  const [data, setData] = useState<PublicOrder | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    apiFetch<{ ok: boolean; data: PublicOrder }>(`/api/public/order-status/${encodeURIComponent(token)}`)
      .then((r) => { if (live) setData(r.data); })
      .catch(() => { if (live) setErr(tx('الرابط غير صالح أو منتهٍ')); });
    return () => { live = false; };
  }, [token]);
  const u = (l: PublicLine) => (l.unit === 'kg' ? tx('كغ') : l.unit === 'yard' ? tx('ياردة') : tx('م'));
  const money = (n: number) => `${fmt(n)}${data?.currency ? ` ${data.currency}` : ''}`;
  return (
    <div dir={isTr() ? 'ltr' : 'rtl'} className="min-h-screen bg-slate-50 p-4 text-slate-900">
      <div className="mx-auto max-w-4xl space-y-3">
        <h1 className="text-xl font-black">{tx('حالة الطلبية')}{data?.orderNo ? ` ${data.orderNo}` : ''}</h1>
        {err && <div data-testid="share-error" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700">{err}</div>}
        {!data && !err && <div className="text-slate-500">{tx('جارٍ التحميل…')}</div>}
        {data && (
          <>
            {data.customerName && <div className="text-base font-bold">{data.customerName}</div>}
            <div className="text-sm text-slate-500">{fmtDate(data.orderDate)} · {tx('الرابط صالح حتى')} {fmtDate(data.expiresAt)}</div>
            <div className="space-y-2">
              {data.lines.map((l, i) => (
                <div key={i} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
                  {l.materialName !== undefined && <div className="font-bold">{l.materialName}{l.designCode ? ` / ${l.designCode}` : ''}{l.colorName ? ` / ${l.colorName}` : ''}{l.colorCode ? ` (${l.colorCode})` : ''}</div>}
                  {l.ordered !== undefined && (
                    <div className="mt-2 grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-4">
                      <div className="rounded bg-slate-50 p-1">{tx('المطلوب')}<div className="font-bold">{fmt(l.ordered)} {u(l)}</div></div>
                      <div className="rounded bg-slate-50 p-1">{tx('الجاهز')}<div className="font-bold">{fmt(l.ready ?? 0)}</div></div>
                      <div className="rounded bg-slate-50 p-1">{tx('المسلّم')}<div className="font-bold">{fmt(l.delivered ?? 0)}</div></div>
                      <div className="rounded bg-slate-50 p-1">{tx('المتبقي')}<div className="font-bold">{fmt(l.remainingDelivery ?? 0)}</div></div>
                    </div>)}
                  <div className="mt-2 flex flex-wrap gap-x-4 text-xs text-slate-600">
                    {l.stage && <span>{tx('المرحلة')}: {STAGE_LABELS[l.stage]}</span>}
                    {l.agreedDeliveryDate && <span>{tx('موعد التسليم')}: {fmtDate(l.agreedDeliveryDate)}</span>}
                    {l.expectedReadyDate && <span>{tx('الجاهزية المتوقعة')}: {fmtDate(l.expectedReadyDate)}</span>}
                    {l.unitPrice !== undefined && <span>{tx('السعر')}: {money(l.unitPrice)}</span>}
                    {l.lineTotal != null && <span>{tx('الإجمالي')}: {money(l.lineTotal)}</span>}
                  </div>
                </div>
              ))}
            </div>
            {data.grandTotal !== undefined && <div className="rounded-xl bg-white p-3 text-sm font-bold" data-testid="share-grand-total">{tx('إجمالي الطلبية')}: {money(data.grandTotal)}</div>}
            <p className="text-xs text-slate-400">{tx('المراحل المعروضة متابعة تقديرية وقابلة للتغيّر.')}</p>
          </>
        )}
      </div>
    </div>
  );
}
