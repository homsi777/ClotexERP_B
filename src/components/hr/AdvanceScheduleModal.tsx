import React, { useState } from 'react';
import { Loader2, Plus, Trash2, X } from 'lucide-react';
import { changeAdvanceSchedule } from '../../lib/api/payrollApi';
import { useToast } from '../NonBlockingToast';

type Row = { key: number; month: string; year: string; amount: string };
let seq = 0;

/** تعديل جدول أقساط سلفة: إعادة توزيع المتبقي غير المدفوع (وغير المُدرَج في مسير) على أشهر ومبالغ جديدة. المجموع يجب أن يساوي المتبقي. */
export const AdvanceScheduleModal: React.FC<{
  advanceId: string;
  advanceNo: string;
  pending: Array<{ due_month: number; due_year: number; amount: string }>;
  onClose: () => void;
  onSaved: () => void;
}> = ({ advanceId, advanceNo, pending, onClose, onSaved }) => {
  const { showToast } = useToast();
  const [rows, setRows] = useState<Row[]>(() => pending.map((p) => ({ key: ++seq, month: String(p.due_month), year: String(p.due_year), amount: String(Number(p.amount)) })));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const remaining = Math.round(pending.reduce((n, p) => n + Number(p.amount), 0) * 100) / 100;
  const sum = Math.round(rows.reduce((n, r) => n + (Number(r.amount) || 0), 0) * 100) / 100;
  const valid = rows.length > 0 && Math.abs(sum - remaining) <= 0.01 && rows.every((r) => Number(r.month) >= 1 && Number(r.month) <= 12 && Number(r.year) >= 2000 && Number(r.amount) > 0);
  const patch = (key: number, p: Partial<Row>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const save = async () => {
    setBusy(true);
    try {
      await changeAdvanceSchedule(advanceId, rows.map((r) => ({ month: Number(r.month), year: Number(r.year), amount: Number(r.amount) })), reason.trim() || null);
      showToast({ type: 'success', message: 'تم تعديل جدول الأقساط' });
      onSaved();
    } catch (e) {
      showToast({ type: 'error', message: e instanceof Error ? e.message : 'تعذّر التعديل' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1300] flex items-center justify-center bg-slate-950/55 p-4" dir="rtl">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h3 className="text-base font-black text-slate-900">جدول أقساط السلفة {advanceNo}</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-3 p-5 text-sm">
          <p className="text-xs text-slate-500">المتبقي غير المدفوع: <b>{remaining.toLocaleString()}</b>. الأقساط المدفوعة أو المُدرَجة في مسير لا تتغير (أخرج القسط من المسير أولاً إن أردت تعديله).</p>
          {rows.map((r) => (
            <div key={r.key} className="grid grid-cols-12 items-center gap-2">
              <input type="number" min={1} max={12} value={r.month} onChange={(e) => patch(r.key, { month: e.target.value })} className="col-span-3 rounded-lg border border-slate-300 px-2 py-1.5" dir="ltr" placeholder="شهر" />
              <input type="number" min={2000} value={r.year} onChange={(e) => patch(r.key, { year: e.target.value })} className="col-span-3 rounded-lg border border-slate-300 px-2 py-1.5" dir="ltr" placeholder="سنة" />
              <input type="number" min={0} step="0.01" value={r.amount} onChange={(e) => patch(r.key, { amount: e.target.value })} className="col-span-5 rounded-lg border border-slate-300 px-2 py-1.5" dir="ltr" placeholder="المبلغ" />
              <button type="button" onClick={() => setRows((cur) => cur.filter((x) => x.key !== r.key))} className="col-span-1 text-slate-400 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
          <button type="button" onClick={() => setRows((cur) => [...cur, { key: ++seq, month: '', year: String(new Date().getFullYear()), amount: '' }])} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700"><Plus className="h-3.5 w-3.5" />إضافة قسط</button>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب التعديل (اختياري)" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <div className={`text-xs font-bold ${Math.abs(sum - remaining) <= 0.01 ? 'text-emerald-700' : 'text-rose-600'}`}>مجموع الأقساط الجديدة: {sum.toLocaleString()} {Math.abs(sum - remaining) <= 0.01 ? '✓' : `(يجب أن يساوي ${remaining.toLocaleString()})`}</div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 font-bold text-slate-600">إلغاء</button>
            <button type="button" disabled={!valid || busy} onClick={() => void save()} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 font-bold text-white disabled:opacity-50">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}حفظ الجدول
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
