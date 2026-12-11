import React, { useEffect, useState } from 'react';
import { tx } from '../../lib/orders/orderI18n';
import { STAGE_LABELS, fetchOrderReport, type OrderReportSummary, type TrackingStage } from '../../lib/api/orderTrackingApi';
import { STATUS_LABELS } from '../../lib/api/samplesApi';

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const qty = (q: { meter: number; kg: number }) => [q.meter ? `${fmt(q.meter)} ${tx('م')}` : '', q.kg ? `${fmt(q.kg)} ${tx('كغ')}` : ''].filter(Boolean).join(' + ') || '0';

/** تقارير إدارية: كل مؤشر قابل للضغط ويفتح تفاصيله في «متابعة المرش». الكميات بوحداتها دون جمع. */
export const OrderReportsPanel: React.FC<{ onDrill: (kpi: string) => void; onSamples: (status?: string) => void }> = ({ onDrill, onSamples }) => {
  const [r, setR] = useState<OrderReportSummary | null>(null);
  useEffect(() => { void fetchOrderReport().then(setR).catch(() => setR(null)); }, []);
  if (!r) return <div className="text-sm text-slate-500">{tx('جارٍ التحميل…')}</div>;
  const tile = (label: string, value: string | number, kpi?: string, tone = 'text-slate-800') => (
    <button type="button" key={label} onClick={() => kpi && onDrill(kpi)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-right hover:bg-slate-50" data-testid={`rep-${label}`}>
      <div className="text-xs text-slate-500">{label}</div><div className={`text-xl font-bold ${tone}`}>{value}</div></button>
  );
  return (
    <div className="space-y-4" dir="rtl" data-testid="order-reports">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tile(tx('بنود مفتوحة'), r.lines, 'all')}{tile(tx('متأخرة'), r.counts.overdue, 'overdue', 'text-rose-700')}{tile(tx('قد تتأخر'), r.counts.atRisk, 'all', 'text-amber-700')}
        {tile(tx('تحتاج تصنيعاً'), r.counts.needsManufacture, 'manufacture', 'text-indigo-700')}{tile(tx('جاهزة جزئياً'), r.counts.partlyReady, 'partly', 'text-emerald-700')}
        {tile(tx('خارج السماحية'), r.counts.outOfTolerance, 'all', 'text-rose-700')}{tile(tx('بانتظار عينة'), r.counts.awaitingSample, 'all', 'text-amber-700')}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 text-sm">
        {([[tx('المطلوب'), 'ordered'], [tx('المحجوز'), 'reserved'], [tx('المسلّم'), 'delivered'], [tx('المتبقي للتسليم'), 'remainingDelivery'], [tx('للتصنيع'), 'toManufacture'], [tx('المتبقي للتأمين'), 'remainingSupply']] as const).map(([l, k]) => (
          <div key={k} className="rounded-xl border bg-white px-3 py-2"><div className="text-xs text-slate-500">{l}</div><b>{qty(r.quantities[k])}</b></div>))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3 text-sm">
        <div className="rounded-xl border bg-white p-3"><b>{tx('حسب المرحلة')}</b>{Object.entries(r.byStage).map(([k, v]) => <div key={k} className="flex justify-between"><span>{STAGE_LABELS[k as TrackingStage] ?? k}</span><span>{v}</span></div>)}</div>
        <div className="rounded-xl border bg-white p-3"><b>{tx('حسب المسؤول')}</b>{r.topFollowUp.map((x) => <div key={x.name} className="flex justify-between"><span>{x.name}</span><span>{x.lines}</span></div>)}</div>
        <div className="rounded-xl border bg-white p-3"><b>{tx('أكثر العملاء بنوداً')}</b>{r.topCustomers.map((x) => <div key={x.name} className="flex justify-between"><span>{x.name}</span><span>{x.lines}</span></div>)}</div>
      </div>
      <div className="rounded-xl border bg-white p-3 text-sm">
        <b>{tx('العينات والتطوير')}</b>
        <div className="mt-1 flex flex-wrap gap-2">{Object.entries(r.samples.byStatus).map(([k, v]) => <button key={k} type="button" onClick={() => onSamples(k)} className="rounded-full bg-slate-100 px-3 py-1 text-xs hover:bg-slate-200">{STATUS_LABELS[k] ?? k}: {v}</button>)}</div>
        <div className="mt-2 text-xs text-slate-600">{tx('نسبة الاعتماد من العينات المحسومة:')} {r.samples.approvalRatePct ?? '—'}{tx('% · نسبة التحويل لطلبيات من المعتمدة:')} {r.samples.convertedRatePct ?? '—'}{tx('% · متوسط الإصدارات')} {r.samples.avgVersions} {tx('(الأقصى')} {r.samples.maxVersions})</div>
        {r.samples.rejectReasons.length > 0 && <div className="mt-1 text-xs">أسباب الرفض: {r.samples.rejectReasons.map((x) => `${x.reason} (${x.n})`).join('، ')}</div>}
        <div className="mt-1 text-xs text-slate-500">{tx('العينات بانتظار الرد لا تُحتسب مرفوضة، والملغاة لا تُحتسب نجاحاً.')}</div>
      </div>
      <p className="text-[11px] text-slate-500">{r.note}</p>
    </div>
  );
};
