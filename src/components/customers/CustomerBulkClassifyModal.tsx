import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { bulkAssignCustomerCategories, type CustomerCategory } from '../../lib/api/customersApi';

/** تصنيف جماعي: للمحدّدين يدوياً أو لكل نتيجة التصفية الحالية. «إضافة» تُبقي التصنيفات الحالية، «استبدال» تضبطها كما اخترت (فارغ = غير مصنف). */
export const CustomerBulkClassifyModal: React.FC<{
  open: boolean;
  categories: CustomerCategory[];
  selectedIds: string[];
  filteredTotal: number;
  filters: { search?: string; status?: string; salesRepId?: string; categoryIds?: string[] };
  onClose: () => void;
  onDone: (r: { matched: number; changed: number }) => void;
}> = ({ open, categories, selectedIds, filteredTotal, filters, onClose, onDone }) => {
  const [target, setTarget] = useState<'selected' | 'filtered'>('selected');
  const [mode, setMode] = useState<'add' | 'set'>('add');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setTarget(selectedIds.length ? 'selected' : 'filtered'); setMode('add'); setPicked(new Set()); setErr(null); } }, [open, selectedIds.length]);
  if (!open) return null;
  const count = target === 'selected' ? selectedIds.length : filteredTotal;
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await bulkAssignCustomerCategories({
        ...(target === 'selected' ? { customerIds: selectedIds } : { filters }),
        categoryIds: [...picked], mode,
      });
      onDone(r);
    } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التصنيف'); }
    finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/55 p-4" dir="rtl" data-testid="bulk-classify-modal">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h3 className="text-base font-black text-slate-900">تصنيف جماعي للعملاء</h3>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 p-5 text-sm">
          {err && <p className="rounded-lg bg-rose-50 p-2 text-rose-700">{err}</p>}
          <div className="space-y-1.5">
            <p className="font-bold text-slate-700">العملاء المستهدفون</p>
            <label className="flex items-center gap-2"><input type="radio" checked={target === 'selected'} disabled={!selectedIds.length} onChange={() => setTarget('selected')} /> المحدّدون يدوياً ({selectedIds.length})</label>
            <label className="flex items-center gap-2"><input type="radio" checked={target === 'filtered'} onChange={() => setTarget('filtered')} /> كل نتيجة التصفية الحالية ({filteredTotal})</label>
          </div>
          <div className="space-y-1.5">
            <p className="font-bold text-slate-700">التصنيفات</p>
            <div className="flex flex-wrap gap-2">
              {categories.filter((c) => c.isActive).map((c) => (
                <label key={c.id} className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-bold ${picked.has(c.id) ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                  <input type="checkbox" className="hidden" checked={picked.has(c.id)}
                    onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} />
                  {c.name}
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="flex items-center gap-2"><input type="radio" checked={mode === 'add'} onChange={() => setMode('add')} /> إضافة للتصنيفات الحالية</label>
            <label className="flex items-center gap-2"><input type="radio" checked={mode === 'set'} onChange={() => setMode('set')} /> استبدال التصنيفات الحالية {picked.size === 0 && <span className="text-xs text-amber-700">(بلا اختيار = إرجاعهم «غير مصنف»)</span>}</label>
          </div>
          <p className="text-[11px] text-slate-500">كل تغيير فعلي يُسجَّل بسجل نشاط العميل. لا أثر على الحسابات أو الأرصدة أو السجل المالي.</p>
          <div className="flex justify-end gap-2">
            <button onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">إلغاء</button>
            <button onClick={() => void submit()} disabled={busy || count === 0 || (mode === 'add' && picked.size === 0)} data-testid="bulk-classify-apply"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} تطبيق على {count} عميل
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
