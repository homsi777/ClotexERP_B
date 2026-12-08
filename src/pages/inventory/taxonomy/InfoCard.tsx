import { useEffect, useState } from 'react';
import { taxonomyApi, type BeforeAfter, type InfoCardData, type InfoRoll, type InfoState } from '../../../lib/api/taxonomyApi';

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const STATE: Record<InfoState, { l: string; c: string }> = {
  ACTIVE: { l: 'فعّال', c: 'bg-green-100 text-green-800' }, EMPTY: { l: 'فارغ', c: 'bg-amber-100 text-amber-800' },
  MERGED: { l: 'مدمج', c: 'bg-slate-200 text-slate-700' }, ARCHIVED: { l: 'مؤرشف', c: 'bg-slate-200 text-slate-700' },
};
const SEASON: Record<string, string> = { SUMMER: 'صيفي', WINTER: 'شتوي', UNCLASSIFIED: 'غير محدد' };
export const stateBadge = (s: InfoState) => <span className={`rounded px-1.5 text-xs ${STATE[s].c}`}>{STATE[s].l}</span>;

export function InfoCardView({ d, title }: { d: InfoCardData; title: string }) {
  const [rolls, setRolls] = useState<InfoRoll[] | null>(null);
  const [err, setErr] = useState('');
  const itemId = d.kind === 'item' ? d.id : d.itemId!;
  const colorId = d.kind === 'color' ? d.id : null;
  return (
    <div className="min-w-64 flex-1 rounded border bg-white p-2 text-xs leading-6">
      <div className="mb-1 flex items-center gap-2 font-semibold text-sm">{title} {stateBadge(d.state)}</div>
      <div>الخامة: <b>{d.kind === 'item' ? d.name : d.itemName}</b> — الكود التجاري: <b>{d.itemCode || '—'}</b></div>
      <div>النوع: <b>{d.stage === 'RAW' ? 'خام' : d.stage === 'FINISHED' ? 'جاهز' : '—'}</b> — الموسم: {SEASON[d.season] ?? d.season} — النقشة: {d.pattern || '—'}</div>
      {d.kind === 'color' && <div>اللون: <b>{d.colorName}</b> — كود اللون: <b>{d.colorCode || '—'}</b></div>}
      <div>المستودعات: {d.warehouses.length ? d.warehouses.join('، ') : '—'}</div>
      <div>الأتواب: <b>{d.rolls}</b> (محجوز: {d.reservedRolls}) — {fmt(d.meters)} م — {fmt(d.kg)} كغ</div>
      {d.state === 'MERGED' && <div className="text-slate-500">دُمج في تعريف آخر (السجل محفوظ)</div>}
      <button type="button" className="mt-1 text-blue-700 underline" onClick={() => { if (rolls) { setRolls(null); return; } void taxonomyApi.infoRolls(itemId, colorId).then(setRolls).catch((e) => setErr((e as Error).message)); }}>
        {rolls ? 'إخفاء الأتواب' : 'تصفّح الأتواب والباركودات ومصدر الاستيراد'}
      </button>
      {err && <div className="text-red-700">{err}</div>}
      {rolls && (
        <div className="mt-1 max-h-40 overflow-auto rounded border">
          {rolls.map((r) => (
            <div key={r.id} className="flex gap-2 border-b px-1">
              <span className="w-32 shrink-0 font-mono">{r.barcode}</span><span className="w-20 shrink-0">{fmt(r.quantity)} {r.unit === 'kg' ? 'كغ' : 'م'}</span>
              <span className="w-20 shrink-0">{r.status}</span>
              <span className="text-slate-500">{r.originalName || r.originalCode ? `الأصل: ${r.originalName ?? ''} / ${r.originalCode ?? ''}` : 'بلا مصدر استيراد'}{r.sourceFile ? ` — ${r.sourceFile}` : ''}</span>
            </div>
          ))}
          {rolls.length === 0 && <div className="p-1 text-slate-400">لا أتواب</div>}
        </div>
      )}
    </div>
  );
}

/** بطاقة معلومات تُحمَّل عند الاختيار (خامة أو لون داخل خامة). */
export function InfoCard({ itemId, colorId, title }: { itemId: string; colorId?: string | null; title: string }) {
  const [d, setD] = useState<InfoCardData | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true; setD(null); setErr('');
    void taxonomyApi.info(itemId, colorId).then((x) => { if (live) setD(x); }).catch((e) => { if (live) setErr((e as Error).message); });
    return () => { live = false; };
  }, [itemId, colorId]);
  if (err) return <div className="text-xs text-red-700">{err}</div>;
  if (!d) return <div className="text-xs text-slate-400">جارٍ تحميل المعلومات…</div>;
  return <InfoCardView d={d} title={title} />;
}

const cmp = (a: number, b: number) => (a === b ? <b>{fmt(a)}</b> : <><span className="text-slate-400 line-through">{fmt(a)}</span> ← <b>{fmt(b)}</b></>);
/** معاينة قبل/بعد لمصدر أو هدف. */
export function BeforeAfterBox({ title, v }: { title: string; v: BeforeAfter }) {
  const name = v.before.kind === 'item' ? v.before.name : `${v.before.itemName} — ${v.before.colorName} / ${v.before.colorCode}`;
  return (
    <div className="min-w-64 flex-1 rounded border bg-white p-2 text-xs leading-6">
      <div className="font-semibold">{title}: {name} {stateBadge(v.after.state)}</div>
      <div>الأتواب: {cmp(v.before.rolls, v.after.rolls)}</div>
      <div>الأمتار: {cmp(v.before.meters, v.after.meters)} — الكيلوغرامات: {cmp(v.before.kg, v.after.kg)}</div>
    </div>
  );
}
