import React, { useMemo, useState } from 'react';
import { tx } from '../../lib/orders/orderI18n';
import { X } from 'lucide-react';
import { useToast } from '../NonBlockingToast';
import { commitOrderImport, previewOrderImport, type ImportPreview, type ImportRowIn } from '../../lib/api/orderTrackingApi';

const COLS = ['رقم الطلبية الخارجي', 'العميل', 'تاريخ الطلبية', 'الخامة', 'الدسان', 'اللون', 'كود اللون', 'الكمية', 'المرحلة', 'موعد التسليم', 'الجاهزية المتوقعة', 'المسؤول', 'ملاحظات'] as const;

function parse(text: string): ImportRowIn[] {
  return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('\t').map((c) => c.trim()))
    .filter((c, i) => !(i === 0 && c[1] === COLS[1]))
    .map((c) => ({ externalNo: c[0] || undefined, customer: c[1] ?? '', date: c[2] || undefined, material: c[3] ?? '', design: c[4] || undefined, colorName: c[5] || undefined, colorCode: c[6] || undefined,
      qty: Number((c[7] ?? '').replace(/,/g, '')), stage: c[8] || undefined, deliveryDate: c[9] || undefined, readyDate: c[10] || undefined, followUp: c[11] || undefined, note: c[12] || undefined }));
}

/** استيراد طلبيات من Excel: لصق الأعمدة بالترتيب، معاينة، ثم اعتماد. لا ينشئ عملاء/خامات ولا حجوزات ولا فواتير. */
export const OrderImportDialog: React.FC<{ onClose: () => void; onDone: () => void }> = ({ onClose, onDone }) => {
  const { showToast } = useToast();
  const [text, setText] = useState('');
  const [pv, setPv] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => parse(text), [text]);
  const run = async (commit: boolean) => {
    setBusy(true);
    try {
      if (!commit) setPv(await previewOrderImport(rows));
      else { const r = await commitOrderImport(rows); showToast({ type: 'success', message: `${tx('أُنشئت')} ${r.created.length} ${tx('طلبية')}` }); onDone(); onClose(); }
    } catch (e) { showToast({ type: 'error', message: e instanceof Error ? e.message : 'تعذر التنفيذ' }); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" dir="rtl">
      <div className="max-h-[92vh] w-full max-w-4xl overflow-auto rounded-2xl bg-white p-5 shadow-xl" data-testid="order-import">
        <div className="mb-2 flex items-center justify-between"><h3 className="text-lg font-bold">{tx('استيراد طلبيات من Excel')}</h3><button type="button" onClick={onClose}><X className="h-5 w-5" /></button></div>
        <p className="mb-1 text-xs text-slate-500">{tx('الأعمدة بالترتيب:')} {COLS.join(' | ')}{tx('. التاريخ بصيغة يوم/شهر/سنة (dd/mm/yyyy). الأسطر التي تشترك برقم الطلبية الخارجي تُجمع في طلبية واحدة. العملاء غير الموجودين لا يُنشأون تلقائياً.')}</p>
        <textarea value={text} onChange={(e) => { setText(e.target.value); setPv(null); }} rows={7} className="w-full rounded-lg border p-2 font-mono text-xs" data-testid="import-text" />
        {pv && (
          <div className="mt-2 text-sm">
            <div className="mb-1">{tx('طلبيات ستُنشأ:')} <b>{pv.summary.ordersToCreate}</b> {tx('· أسطر صالحة')} {pv.summary.ok} {tx('· أخطاء')} <b className="text-rose-700">{pv.summary.errors}</b> {tx('· مكررة')} {pv.summary.duplicates}</div>
            <ul className="max-h-48 space-y-0.5 overflow-auto text-xs">{pv.rows.filter((r) => r.errors.length || r.warnings.length).map((r) => (
              <li key={r.index} className={r.errors.length ? 'text-rose-700' : 'text-amber-700'}>{tx('سطر')} {r.index + 1}: {[...r.errors, ...r.warnings].join(' · ')}</li>))}</ul>
          </div>)}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" disabled={busy || !rows.length} onClick={() => void run(false)} className="rounded-lg border px-4 py-2 text-sm">{tx('معاينة')}</button>
          <button type="button" disabled={busy || !pv || pv.summary.ordersToCreate === 0} data-testid="import-commit" onClick={() => void run(true)} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{tx('اعتماد الاستيراد')}</button>
        </div>
      </div>
    </div>
  );
};
