import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Warehouse, X } from 'lucide-react';
import { listCartelaWarehouses, saveCartelaWarehouses, type CartelaWarehouse } from '../../lib/api/cartelaApi';

/**
 * فلتر مستودعات الكارتيلات (الجاهز): تُربَط مستودعات الأقمشة المرادة بالكارتيلات، ثم تُعرض كشرائح يُفعَّل منها ما يلزم؛
 * فتُظهر القائمة الكارتيلات التي لصنفها المربوط متاح بتلك المستودعات فقط (مع متاحها). بلا اختيار = القائمة كاملة كما كانت.
 */
export const CartelaWarehouseFilter: React.FC<{
  selected: string[];
  onChange: (ids: string[]) => void;
}> = ({ selected, onChange }) => {
  const [all, setAll] = useState<CartelaWarehouse[]>([]);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setAll(await listCartelaWarehouses()); } catch { setAll([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const linked = all.filter((w) => w.linked);
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await saveCartelaWarehouses([...draft]);
      await load();
      onChange(selected.filter((id) => draft.has(id)));
      setOpen(false);
    } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر الحفظ'); }
    finally { setBusy(false); }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/60 px-4 py-2" data-testid="cartela-wh-filter">
      <span className="text-xs font-black text-slate-600">المستودعات:</span>
      {linked.length === 0 && <span className="text-xs text-slate-400">لا مستودعات مربوطة — اربط مستودعات الجاهز لتصفية الكارتيلات حسب متاحها</span>}
      {linked.map((w) => (
        <button
          key={w.id}
          type="button"
          onClick={() => toggle(w.id)}
          data-testid={`cartela-wh-chip-${w.id}`}
          className={`rounded-full border px-3 py-1 text-xs font-black transition ${selected.includes(w.id) ? 'border-violet-700 bg-violet-700 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-violet-600'}`}
        >
          {w.name}
        </button>
      ))}
      {selected.length > 0 && (
        <button type="button" onClick={() => onChange([])} className="text-xs font-bold text-slate-500 hover:text-slate-800">إلغاء الفلتر</button>
      )}
      <button
        type="button"
        onClick={() => { setDraft(new Set(linked.map((w) => w.id))); setErr(null); setOpen(true); }}
        data-testid="cartela-wh-link"
        className="mr-auto inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
      >
        <Warehouse className="h-3.5 w-3.5" /> ربط مستودعات
      </button>

      {open && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/55 p-4" dir="rtl" data-testid="cartela-wh-modal">
          <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h3 className="text-base font-black text-slate-900">ربط مستودعات الكارتيلات</h3>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>
            <div className="max-h-[55vh] space-y-1.5 overflow-auto p-5 text-sm">
              <p className="mb-2 text-xs text-slate-500">اختر مستودعات الأقمشة المهمة للكارتيلات (مثل مستودعات الجاهز) دون الخام. التغيير لا يمسّ أي مخزون.</p>
              {err && <p className="rounded-lg bg-rose-50 p-2 text-rose-700">{err}</p>}
              {all.map((w) => (
                <label key={w.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 hover:bg-slate-50">
                  <input type="checkbox" checked={draft.has(w.id)} data-testid={`cartela-wh-opt-${w.id}`}
                    onChange={() => setDraft((p) => { const n = new Set(p); if (n.has(w.id)) n.delete(w.id); else n.add(w.id); return n; })} />
                  {w.name}
                </label>
              ))}
              {all.length === 0 && <p className="text-slate-400">لا توجد مستودعات</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">إلغاء</button>
              <button type="button" onClick={() => void save()} disabled={busy} data-testid="cartela-wh-save"
                className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} حفظ الربط
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
