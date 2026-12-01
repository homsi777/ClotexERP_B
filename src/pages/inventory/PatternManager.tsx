import React, { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { createPattern, listPatterns, updatePattern, type FabricPattern } from '../../lib/api/seasonApi';

/** إدارة قائمة أنماط القماش (داخلية): إضافة نمط جديد، إعادة تسمية، وتعطيل/تفعيل — بلا حذف وبلا تعديل برمجي. */
export const PatternManager: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<FabricPattern[]>([]);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(() => { void listPatterns(true).then(setList).catch((e) => setErr(e instanceof Error ? e.message : 'تعذّر التحميل')); }, []);
  useEffect(() => { if (open) load(); }, [open, load]);

  const run = async (fn: () => Promise<unknown>) => {
    setErr('');
    try { await fn(); load(); onChanged?.(); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر الحفظ'); }
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
        إدارة أنماط القماش
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h3 className="font-bold">أنماط القماش (داخلي)</h3>
              <button type="button" onClick={() => setOpen(false)} aria-label="إغلاق"><X className="h-5 w-5 text-slate-400" /></button>
            </div>
            <div className="max-h-80 space-y-2 overflow-auto p-4">
              {err && <p className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700">{err}</p>}
              {list.map((p) => (
                <div key={p.id} className="flex items-center gap-2">
                  <input defaultValue={p.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== p.name) void run(() => updatePattern(p.id, { name: v })); }}
                    className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
                  <span className="w-16 text-center text-[11px] text-slate-500">{p.items ?? 0} خامة</span>
                  <label className="flex items-center gap-1 text-xs">
                    <input type="checkbox" checked={p.is_active} onChange={(e) => void run(() => updatePattern(p.id, { isActive: e.target.checked }))} />نشط
                  </label>
                </div>
              ))}
            </div>
            <form className="flex gap-2 border-t border-slate-200 p-4" onSubmit={(e) => { e.preventDefault(); const v = name.trim(); if (!v) return; void run(async () => { await createPattern(v); setName(''); }); }}>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="اسم نمط جديد" className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700">إضافة</button>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
