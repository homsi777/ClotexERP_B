import React, { useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { tx } from '../../lib/orders/orderI18n';
import { fmtDate } from '../../lib/dateFormat';
import { X } from 'lucide-react';
import { useToast } from '../NonBlockingToast';
import { commitOrderImport, previewOrderImport, type ImportPreview, type ImportRowIn } from '../../lib/api/orderTrackingApi';

const COLS = ['رقم الطلبية الخارجي', 'العميل', 'تاريخ الطلبية', 'الخامة', 'الدسان', 'اللون', 'كود اللون', 'الكمية', 'المرحلة', 'موعد التسليم', 'الجاهزية المتوقعة', 'المسؤول', 'ملاحظات'] as const;

const cell = (v: unknown): string => (v instanceof Date ? fmtDate(v) : v == null ? '' : String(v).trim());

function fromMatrix(m: unknown[][]): ImportRowIn[] {
  return m.map((r) => r.map(cell)).filter((c) => c.some(Boolean)).filter((c, i) => !(i === 0 && (c[1] === COLS[1] || c[1] === tx(COLS[1]))))
    .map((c) => ({ externalNo: c[0] || undefined, customer: c[1] ?? '', date: c[2] || undefined, material: c[3] ?? '', design: c[4] || undefined, colorName: c[5] || undefined, colorCode: c[6] || undefined,
      qty: Number((c[7] ?? '').replace(/,/g, '')), stage: c[8] || undefined, deliveryDate: c[9] || undefined, readyDate: c[10] || undefined, followUp: c[11] || undefined, note: c[12] || undefined }));
}
const fromText = (text: string) => fromMatrix(text.split(/\r?\n/).map((l) => l.split('\t')));

/**
 * استيراد طلبيات من Excel بمراحل: (1) رفع ملف أو لصق، (2) معاينة وتحقق من العملاء والخامات والتواريخ والكميات والتكرار،
 * (3) تصحيح الأسطر وإعادة التحقق، (4) اعتماد بعد المراجعة. لا ينشئ عملاء/خامات/ألواناً ولا حجوزات ولا فواتير ولا مخزوناً.
 */
export const OrderImportDialog: React.FC<{ onClose: () => void; onDone: () => void }> = ({ onClose, onDone }) => {
  const { showToast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [rows, setRows] = useState<ImportRowIn[]>([]);
  const [pv, setPv] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ created: Array<{ orderNo: string; lines: number }>; summary: ImportPreview['summary'] } | null>(null);

  const setRowsFresh = (r: ImportRowIn[]) => { setRows(r); setPv(null); };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const m = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '' });
      setText(''); setRowsFresh(fromMatrix(m));
    } catch { showToast({ type: 'error', message: tx('تعذّرت قراءة الملف') }); }
    if (fileRef.current) fileRef.current.value = '';
  };
  const edit = (i: number, patch: Partial<ImportRowIn>) => setRowsFresh(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const run = async (commit: boolean) => {
    setBusy(true);
    try {
      if (!commit) setPv(await previewOrderImport(rows));
      else {
        if (pv && pv.summary.errors > 0 && !window.confirm(`${tx('سيتم تجاهل الأسطر/الطلبيات التي بها أخطاء:')} ${pv.summary.errors}. ${tx('متابعة الاعتماد؟')}`)) return;
        const r = await commitOrderImport(rows); setDone(r); onDone();
      }
    } catch (e) { showToast({ type: 'error', message: e instanceof Error ? e.message : tx('تعذر التنفيذ') }); } finally { setBusy(false); }
  };
  const byIndex = new Map((pv?.rows ?? []).map((r) => [r.index, r]));
  const inp = 'w-full min-w-[70px] rounded border border-slate-200 px-1 py-0.5 text-xs';
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" dir="rtl">
      <div className="max-h-[92vh] w-full max-w-6xl overflow-auto rounded-2xl bg-white p-5 shadow-xl" data-testid="order-import">
        <div className="mb-2 flex items-center justify-between"><h3 className="text-lg font-bold">{tx('استيراد طلبيات من Excel')}</h3><button type="button" onClick={onClose}><X className="h-5 w-5" /></button></div>
        {done ? (
          <div className="space-y-2 text-sm" data-testid="import-result">
            <div className="rounded-lg bg-emerald-50 p-3 font-bold text-emerald-800">{tx('تم الاستيراد: أُنشئت')} {done.created.length} {tx('طلبية')}</div>
            <div>{tx('أسطر الملف:')} {done.summary.rows} · {tx('أسطر صالحة')} {done.summary.ok} · {tx('أخطاء (تُجوهلت)')} {done.summary.errors} · {tx('مكررة (تُخطّيت)')} {done.summary.duplicates}</div>
            <ul className="list-disc pr-5">{done.created.map((c) => <li key={c.orderNo}>{tx('طلبية')} {c.orderNo} — {c.lines} {tx('بند')}</li>)}</ul>
            <p className="text-xs text-slate-500">{tx('لم يُنشأ أي مخزون أو حجز أو قيد محاسبي أو عميل/خامة جديدة.')}</p>
            <div className="flex justify-end"><button type="button" className="rounded-lg bg-indigo-600 px-4 py-2 text-white" onClick={onClose}>{tx('إغلاق')}</button></div>
          </div>
        ) : (
          <>
            <p className="mb-1 text-xs text-slate-500">{tx('الأعمدة بالترتيب:')} {COLS.map((c) => tx(c)).join(' | ')}{tx('. التاريخ بصيغة يوم/شهر/سنة (dd/mm/yyyy). الأسطر التي تشترك برقم الطلبية الخارجي تُجمع في طلبية واحدة. العملاء غير الموجودين لا يُنشأون تلقائياً.')}</p>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" data-testid="import-file" onChange={(e) => void onFile(e.target.files?.[0])} className="text-xs" />
              <span className="text-xs text-slate-500">{tx('أو الصق الأعمدة من Excel:')}</span>
            </div>
            <textarea value={text} onChange={(e) => { setText(e.target.value); setRowsFresh(fromText(e.target.value)); }} rows={3} className="w-full rounded-lg border p-2 font-mono text-xs" data-testid="import-text" />
            {rows.length > 0 && (
              <div className="mt-2 max-h-[40vh] overflow-auto rounded-lg border" data-testid="import-grid">
                <table className="w-full min-w-[1100px] text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className="p-1">#</th>{COLS.map((c) => <th key={c} className="p-1 text-right">{tx(c)}</th>)}<th className="p-1">{tx('التحقق')}</th></tr></thead>
                  <tbody>{rows.map((r, i) => {
                    const v = byIndex.get(i); const bad = v && (v.errors.length > 0);
                    return (
                      <tr key={i} className={`border-t ${bad ? 'bg-rose-50' : v?.status === 'DUPLICATE' ? 'bg-amber-50' : ''}`}>
                        <td className="p-1 text-center">{i + 1}</td>
                        <td><input className={inp} value={r.externalNo ?? ''} onChange={(e) => edit(i, { externalNo: e.target.value || undefined })} /></td>
                        <td><input className={inp} value={r.customer} onChange={(e) => edit(i, { customer: e.target.value })} /></td>
                        <td><input className={inp} value={r.date ?? ''} onChange={(e) => edit(i, { date: e.target.value || undefined })} placeholder="dd/mm/yyyy" /></td>
                        <td><input className={inp} value={r.material} onChange={(e) => edit(i, { material: e.target.value })} /></td>
                        <td><input className={inp} value={r.design ?? ''} onChange={(e) => edit(i, { design: e.target.value || undefined })} /></td>
                        <td><input className={inp} value={r.colorName ?? ''} onChange={(e) => edit(i, { colorName: e.target.value || undefined })} /></td>
                        <td><input className={inp} value={r.colorCode ?? ''} onChange={(e) => edit(i, { colorCode: e.target.value || undefined })} /></td>
                        <td><input className={inp} value={Number.isFinite(r.qty) ? String(r.qty) : ''} onChange={(e) => edit(i, { qty: Number(e.target.value.replace(/,/g, '')) })} /></td>
                        <td><input className={inp} value={r.stage ?? ''} onChange={(e) => edit(i, { stage: e.target.value || undefined })} /></td>
                        <td><input className={inp} value={r.deliveryDate ?? ''} onChange={(e) => edit(i, { deliveryDate: e.target.value || undefined })} placeholder="dd/mm/yyyy" /></td>
                        <td><input className={inp} value={r.readyDate ?? ''} onChange={(e) => edit(i, { readyDate: e.target.value || undefined })} placeholder="dd/mm/yyyy" /></td>
                        <td><input className={inp} value={r.followUp ?? ''} onChange={(e) => edit(i, { followUp: e.target.value || undefined })} /></td>
                        <td><input className={inp} value={r.note ?? ''} onChange={(e) => edit(i, { note: e.target.value || undefined })} /></td>
                        <td className={`p-1 ${bad ? 'text-rose-700' : v?.status === 'DUPLICATE' ? 'text-amber-700' : 'text-emerald-700'}`}>{v ? (v.status === 'OK' && !v.warnings.length ? '✓' : [...v.errors, ...v.warnings].join(' · ') || '✓') : ''}</td>
                      </tr>);
                  })}</tbody>
                </table>
              </div>)}
            {pv && (
              <div className="mt-2 text-sm">{tx('طلبيات ستُنشأ:')} <b>{pv.summary.ordersToCreate}</b> {tx('· أسطر صالحة')} {pv.summary.ok} {tx('· أخطاء')} <b className="text-rose-700">{pv.summary.errors}</b> {tx('· مكررة')} {pv.summary.duplicates}
                {pv.summary.errors > 0 && <span className="mr-2 text-xs text-rose-700">{tx('صحّح الأسطر الحمراء في الجدول ثم أعد المعاينة، أو اعتمد وتُتجاهل الأسطر الخاطئة.')}</span>}</div>)}
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" disabled={busy || !rows.length} data-testid="import-preview" onClick={() => void run(false)} className="rounded-lg border px-4 py-2 text-sm">{pv ? tx('إعادة التحقق') : tx('معاينة وتحقق')}</button>
              <button type="button" disabled={busy || !pv || pv.summary.ordersToCreate === 0} data-testid="import-commit" onClick={() => void run(true)} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{tx('اعتماد الاستيراد')}</button>
            </div>
          </>)}
      </div>
    </div>
  );
};
