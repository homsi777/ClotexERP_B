import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { applyInvoicePrices, previewInvoicePrices, type PriceEditKind, type PriceEditPreviewDto } from '../../lib/api/invoicePriceEditApi';

const fmt = (n: number) => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * تعديل أسعار بنود فاتورة من كشف العميل/المورد (مؤكدة أو مستوردة من القديم أو حالية): السعر فقط وما يترتب عليه حسابياً.
 * الكمية وحركة المخزون لا تتغير. يعرض إجمالي البند والفاتورة الجديد وفرق رصيد الطرف قبل الحفظ، ويسجَّل السعر قبل/بعد.
 */
export const InvoicePriceEditModal: React.FC<{
  open: boolean;
  kind: PriceEditKind;
  invoiceId: string | null;
  onClose: () => void;
  onSaved: () => void;
}> = ({ open, kind, invoiceId, onClose, onSaved }) => {
  const [pv, setPv] = useState<PriceEditPreviewDto | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const seq = useRef(0);

  const changedLines = useCallback((pvv: PriceEditPreviewDto | null, d: Record<string, string>) =>
    (pvv?.lines ?? [])
      .filter((l) => d[l.lineId] !== undefined && d[l.lineId] !== '' && Math.abs(Number(d[l.lineId]) - l.oldPrice) > 1e-6)
      .map((l) => ({ lineId: l.lineId, unitPrice: Number(d[l.lineId]) })), []);

  useEffect(() => {
    if (!open || !invoiceId) return;
    setPv(null); setDrafts({}); setErr(null); setNote('');
    setBusy(true);
    void previewInvoicePrices(kind, invoiceId, []).then(setPv).catch((e) => setErr(e instanceof Error ? e.message : 'تعذّر تحميل الفاتورة')).finally(() => setBusy(false));
  }, [open, invoiceId, kind]);

  // إعادة حساب المعاينة (من الخادم) عند تغيير أي سعر
  useEffect(() => {
    if (!open || !invoiceId || !pv) return;
    const edits = changedLines(pv, drafts);
    const id = ++seq.current;
    const timer = setTimeout(() => {
      setBusy(true); setErr(null);
      previewInvoicePrices(kind, invoiceId, edits)
        .then((r) => { if (id === seq.current) setPv((cur) => (cur ? { ...r } : r)); })
        .catch((e) => { if (id === seq.current) setErr(e instanceof Error ? e.message : 'تعذّر الحساب'); })
        .finally(() => { if (id === seq.current) setBusy(false); });
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts]);

  if (!open || !invoiceId) return null;
  const edits = changedLines(pv, drafts);
  const diff = pv?.totals.diff ?? 0;
  const partyWord = kind === 'SALES' ? 'العميل' : 'المورد';

  const save = async () => {
    if (!pv || !edits.length) return;
    const sign = diff >= 0 ? 'زيادة' : 'نقص';
    if (!window.confirm(`تأكيد تعديل ${edits.length} سعر؟\nإجمالي الفاتورة: ${fmt(pv.totals.oldTotal)} ← ${fmt(pv.totals.newTotal)} ${pv.currency}\n${sign} على رصيد ${partyWord}: ${fmt(Math.abs(diff))} ${pv.currency}\nالكمية وحركة المخزون لا تتغيران.`)) return;
    setSaving(true); setErr(null);
    try { await applyInvoicePrices(kind, invoiceId, edits, note.trim() || undefined); onSaved(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر الحفظ'); }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[1250] flex items-center justify-center bg-slate-900/55 p-3" dir="rtl" data-testid="price-edit-modal">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div>
            <h3 className="text-base font-black text-slate-900">تعديل الأسعار — {pv ? `${kind === 'SALES' ? 'فاتورة بيع' : 'فاتورة شراء'} ${pv.invoiceNo}` : '…'}</h3>
            <p className="text-xs text-slate-500">{pv?.partyName}{pv ? ` — ${pv.currency}` : ''}{pv && pv.status !== 'CONFIRMED' ? ' — (مسودة: لا أثر على الرصيد قبل التأكيد)' : ''}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 space-y-3 overflow-auto p-4">
          {err && <p className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700" data-testid="price-edit-error">{err}</p>}
          {!pv && busy && <p className="py-8 text-center text-slate-500"><Loader2 className="ml-1 inline h-4 w-4 animate-spin" />جارٍ التحميل…</p>}
          {pv && (
            <>
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[680px] text-right text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-600">
                    <tr><th className="p-2">#</th><th className="p-2">البيان</th><th className="p-2">الكمية</th><th className="p-2">السعر الحالي</th><th className="p-2">السعر الجديد</th><th className="p-2">إجمالي البند</th></tr>
                  </thead>
                  <tbody>
                    {pv.lines.map((l) => (
                      <tr key={l.lineId} className={`border-t border-slate-100 ${l.changed ? 'bg-amber-50/60' : ''}`} data-testid="price-edit-line">
                        <td className="p-2 text-slate-400">{l.lineNo}</td>
                        <td className="max-w-[260px] truncate p-2 font-semibold" title={l.description}>{l.description || '—'}</td>
                        <td className="p-2 font-mono" dir="ltr">{fmt(l.quantity)} {l.unit === 'kg' ? 'كجم' : l.unit === 'yard' ? 'ياردة' : 'م'}</td>
                        <td className="p-2 font-mono text-slate-500" dir="ltr">{fmt(l.oldPrice)}</td>
                        <td className="p-2">
                          <input type="number" min="0" step="0.0001" dir="ltr" value={drafts[l.lineId] ?? ''} placeholder={String(l.oldPrice)}
                            data-testid="price-edit-input"
                            onChange={(e) => setDrafts((d) => ({ ...d, [l.lineId]: e.target.value }))}
                            className="w-28 rounded-lg border border-slate-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                        </td>
                        <td className="p-2 font-mono" dir="ltr">
                          {l.changed ? <><span className="text-slate-400 line-through">{fmt(l.oldTotal)}</span> <b className="text-amber-800">{fmt(l.newTotal)}</b></> : fmt(l.oldTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid gap-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3 text-sm sm:grid-cols-3" data-testid="price-edit-summary">
                <div><div className="text-xs text-slate-500">إجمالي الفاتورة</div><div className="font-mono font-bold" dir="ltr">{fmt(pv.totals.oldTotal)} → <span className="text-indigo-800">{fmt(pv.totals.newTotal)}</span> {pv.currency}</div></div>
                <div><div className="text-xs text-slate-500">الفرق</div><div className={`font-mono font-black ${diff > 0 ? 'text-rose-700' : diff < 0 ? 'text-emerald-700' : 'text-slate-500'}`} dir="ltr">{diff > 0 ? '+' : ''}{fmt(diff)} {pv.currency}</div></div>
                <div><div className="text-xs text-slate-500">رصيد {partyWord} ({pv.balance.side})</div><div className="font-mono font-bold" dir="ltr">{fmt(pv.balance.before)} → <span className="text-indigo-800">{fmt(pv.balance.after)}</span> {pv.balance.currency}</div></div>
              </div>
              <label className="block text-xs font-bold text-slate-600">ملاحظة (اختياري)
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="سبب التعديل"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <p className="text-[11px] text-slate-500">يُسجَّل السعر قبل وبعد في الفاتورة وفي سجل نشاط {partyWord}. الكمية وحركة المخزون وتكلفة البضاعة المباعة لا تتغير؛ يتحدّث الرصيد وكشف الحساب والتقارير تلقائياً.</p>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
          {busy && pv && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">إلغاء</button>
          <button type="button" onClick={() => void save()} disabled={saving || busy || !edits.length} data-testid="price-edit-save"
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 text-sm font-bold text-white disabled:opacity-40">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} حفظ الأسعار ({edits.length})
          </button>
        </div>
      </div>
    </div>
  );
};
