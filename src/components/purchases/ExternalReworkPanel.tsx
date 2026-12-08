import { useEffect, useState } from 'react';
import { getJobRollsApi, REWORK_LABEL, type JobMeta, type ReworkKind } from '../../lib/api/externalMfgApi';
import { bulkLookupRolls, type FabricRollDto } from '../../lib/api/fabricRollsApi';

/**
 * إعادة إرسال أتواب لجهة المصنعية مرتبطة بالإرسالية الأصلية: النوع (مجانية/تبديل/مدفوعة) يختاره المستخدم صراحةً ولا يُحتسب شيء تلقائياً.
 * يمكن إضافة كل الأتواب الراجعة من الأصل أو تحديد أتواب بعينها.
 */
export const ExternalReworkPanel = ({ previousJobId, kind, reason, onKind, onReason, onAdd, onJob }: {
  previousJobId: string; kind: ReworkKind | ''; reason: string; onKind: (k: ReworkKind | '') => void; onReason: (v: string) => void;
  onAdd: (rolls: FabricRollDto[]) => void; onJob: (j: JobMeta) => void;
}) => {
  const [rolls, setRolls] = useState<FabricRollDto[]>([]); const [job, setJob] = useState<JobMeta | null>(null); const [pick, setPick] = useState<Set<string>>(new Set()); const [err, setErr] = useState('');
  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/i.test(previousJobId)) { setRolls([]); setJob(null); return; }
    let live = true;
    void (async () => {
      try {
        const r = await getJobRollsApi(previousJobId);
        if (!live) return;
        setJob(r.job); if (r.job) onJob(r.job);
        const back = r.rolls.filter((x) => x.origin === 'RETURNED' && (x.status === 'AVAILABLE' || x.status === 'DAMAGED')).map((x) => x.barcode);
        setRolls(back.length ? await bulkLookupRolls(back) : []); setErr('');
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : 'تعذّر تحميل أتواب الإرسالية الأصلية'); }
    })();
    return () => { live = false; };
  }, [previousJobId]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => setPick((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <section className="space-y-3 rounded-xl border-2 border-indigo-200 bg-indigo-50/40 p-4" dir="rtl">
      <h3 className="font-black text-indigo-900">إعادة إرسال لجهة المصنعية {job ? `— مرتبطة بالإرسالية ${job.job_no} (${job.supplier_name})` : ''}</h3>
      {err && <div role="alert" className="text-sm font-bold text-rose-700">{err}</div>}
      <div className="flex flex-wrap gap-3 text-sm">
        {(Object.keys(REWORK_LABEL) as ReworkKind[]).map((k) => <label key={k} className={`cursor-pointer rounded-lg border px-3 py-1.5 ${kind === k ? 'border-indigo-600 bg-white font-bold' : 'bg-white/60'}`}><input type="radio" name="reworkKind" className="ml-1" checked={kind === k} onChange={() => onKind(k)} />{REWORK_LABEL[k]}</label>)}
        <label className={`cursor-pointer rounded-lg border px-3 py-1.5 ${kind === '' ? 'border-slate-500 bg-white font-bold' : 'bg-white/60'}`}><input type="radio" name="reworkKind" className="ml-1" checked={kind === ''} onChange={() => onKind('')} />مرحلة تالية عادية (بلا إعادة)</label>
      </div>
      {kind && kind !== 'PAID_REDO' && <p className="text-xs font-bold text-emerald-800">لن تُحتسب مصنعية جديدة على هذه الإرسالية: تُسجَّل بنودها «مستبعدة» بملاحظة، ولا تُسعَّر. التكلفة السابقة للأتواب تبقى كما هي.</p>}
      {kind === 'PAID_REDO' && <p className="text-xs text-slate-700">ستُفوتر مصنعية هذه الإرسالية كالمعتاد من شاشة الفوترة، دون أي تسعير تلقائي.</p>}
      {kind && <textarea className="w-full rounded border p-2 text-sm" rows={2} placeholder="سبب إعادة الإرسال (مطلوب)" value={reason} onChange={(e) => onReason(e.target.value)} />}
      <div>
        <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
          <b>الأتواب الراجعة من الإرسالية الأصلية ({rolls.length})</b>
          <button type="button" className="rounded border bg-white px-2 py-0.5 text-xs font-bold" onClick={() => setPick(new Set(rolls.map((r) => r.id)))}>تحديد الكل</button>
          <button type="button" className="rounded border bg-white px-2 py-0.5 text-xs font-bold" onClick={() => setPick(new Set())}>إلغاء التحديد</button>
          <button type="button" disabled={!pick.size} className="rounded bg-indigo-700 px-3 py-0.5 text-xs font-bold text-white disabled:opacity-40" onClick={() => { onAdd(rolls.filter((r) => pick.has(r.id))); setPick(new Set()); }}>إضافة المحدد للإرسالية</button>
        </div>
        {!rolls.length && <p className="text-xs text-slate-500">لا أتواب متاحة (يجب أن تكون راجعة ومتاحة بالمخزون).</p>}
        <div className="grid max-h-56 gap-1 overflow-auto sm:grid-cols-2">
          {rolls.map((r) => <label key={r.id} className="flex items-center gap-2 rounded border bg-white px-2 py-1 text-xs"><input type="checkbox" checked={pick.has(r.id)} onChange={() => toggle(r.id)} /><span className="font-mono font-bold">{r.barcode}</span><span>{r.item_name}</span><span className="font-mono text-slate-500">{Number(r.length_m).toLocaleString('en-US')} م</span></label>)}
        </div>
      </div>
    </section>
  );
};
