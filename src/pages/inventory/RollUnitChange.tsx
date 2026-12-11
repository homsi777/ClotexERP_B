import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtDateTime } from '../../lib/dateFormat';
import { useSearchParams } from 'react-router-dom';
import { rollUnitApi, type TargetUnit, type UnitChangePreview, type UnitOperation, type UnitSelection } from '../../lib/api/rollUnitApi';
import { listFabricItems, getFabricItemColors, type ApiFabricItem, type ApiFabricItemColorOption } from '../../lib/api/fabricItemsApi';
import { displayItemCode } from '../../lib/importDisplay';

const n = (v: number | null | undefined, d = 3) => (v === null || v === undefined ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: d }));
const unitLabel = (u: 'METER' | 'KG') => (u === 'KG' ? 'كغ' : 'متر');

/** تغيير وحدة المخزون الأساسية للتوب (متر ↔ كيلو): معاينة ثم تأكيد؛ لا تحويل تلقائي لأي توب. */
export function RollUnitChange() {
  const [params] = useSearchParams();
  const [mode, setMode] = useState<'barcodes' | 'class'>(params.get('barcode') ? 'barcodes' : 'barcodes');
  const [barcodes, setBarcodes] = useState(params.get('barcode') ?? '');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<ApiFabricItem[]>([]);
  const [itemId, setItemId] = useState('');
  const [colors, setColors] = useState<ApiFabricItemColorOption[]>([]);
  const [colorId, setColorId] = useState('');
  const [target, setTarget] = useState<TargetUnit>('KG');
  const [preview, setPreview] = useState<UnitChangePreview | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; list?: string[] } | null>(null);
  const [ops, setOps] = useState<UnitOperation[]>([]);
  const keyRef = useRef<string>('');

  const loadOps = () => rollUnitApi.operations().then(setOps).catch(() => setOps([]));
  useEffect(() => { void loadOps(); }, []);
  useEffect(() => {
    if (mode !== 'class' || search.trim().length < 2) return;
    const h = setTimeout(() => { void listFabricItems({ search: search.trim(), pageSize: 20, inStock: true }).then((r) => setItems(r.data)).catch(() => setItems([])); }, 300);
    return () => clearTimeout(h);
  }, [search, mode]);
  useEffect(() => { setColorId(''); setColors([]); if (itemId) void getFabricItemColors(itemId).then(setColors).catch(() => setColors([])); }, [itemId]);

  const selection = (): UnitSelection =>
    mode === 'barcodes' ? { barcodes: barcodes.split(/[\s,،;]+/).map((x) => x.trim()).filter(Boolean) } : { itemId, colorId: colorId || null };
  const overrides = useMemo(() => Object.fromEntries(Object.entries(edits).filter(([, v]) => v !== '' && Number(v) > 0).map(([k, v]) => [k, Number(v)])), [edits]);

  const runPreview = async (ov = overrides) => {
    setBusy(true); setMsg(null);
    try { setPreview(await rollUnitApi.preview(selection(), target, ov)); keyRef.current = ''; }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'تعذرت المعاينة' }); }
    finally { setBusy(false); }
  };
  const apply = async () => {
    if (!preview || reason.trim().length < 3) return;
    setBusy(true); setMsg(null);
    try {
      keyRef.current ||= (crypto.randomUUID?.() ?? `k-${Date.now()}-${Math.random()}`);
      const r = await rollUnitApi.apply(selection(), target, overrides, reason.trim(), keyRef.current);
      setMsg({ ok: true, text: `تم تغيير وحدة ${String((r.summary as { rolls?: number }).rolls ?? '')} توب` });
      setPreview(null); setEdits({}); setReason(''); void loadOps();
    } catch (e) {
      const x = e as { message?: string; body?: { conflicts?: string[] } };
      setMsg({ ok: false, text: x.message ?? 'تعذر التنفيذ', list: x.body?.conflicts });
    } finally { setBusy(false); }
  };
  const undo = async (id: string) => {
    if (!window.confirm('التراجع عن هذه العملية وإرجاع الأتواب لوحدتها وكميتها وتكلفتها السابقة؟')) return;
    setBusy(true); setMsg(null);
    try { const r = await rollUnitApi.undo(id); setMsg({ ok: true, text: `تم التراجع (${r.restored} توب)` }); void loadOps(); }
    catch (e) { const x = e as { message?: string; body?: { conflicts?: string[] } }; setMsg({ ok: false, text: x.message ?? 'تعذر التراجع', list: x.body?.conflicts }); }
    finally { setBusy(false); }
  };

  const live = preview?.rows.filter((r) => !r.skipped) ?? [];
  const canApply = !!preview && live.length > 0 && preview.blocked === 0 && reason.trim().length >= 3 && !busy;

  return (
    <div className="space-y-4 p-4" dir="rtl">
      <h1 className="text-xl font-black">تغيير وحدة قياس التوب (متر ↔ كيلو)</h1>
      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        لا يُغيَّر أي توب تلقائياً. الكمية الجديدة تُحسب من الوزن/الطول المسجّل وتُعدَّل قبل التأكيد؛ القيمة الإجمالية للتوب تبقى كما هي وتُعاد حساب تكلفة الوحدة، والباركود والتصنيف والمستودع لا يتغيّران، والمستندات والحركات التاريخية تبقى كما هي.
      </p>

      <div className="space-y-3 rounded-xl border bg-white p-4">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setMode('barcodes')} className={`rounded-lg border px-3 py-1.5 text-sm font-bold ${mode === 'barcodes' ? 'bg-indigo-600 text-white' : 'bg-white'}`}>أتواب محددة (باركود)</button>
          <button type="button" onClick={() => setMode('class')} className={`rounded-lg border px-3 py-1.5 text-sm font-bold ${mode === 'class' ? 'bg-indigo-600 text-white' : 'bg-white'}`}>كل أتواب تصنيف</button>
        </div>
        {mode === 'barcodes' ? (
          <textarea aria-label="الباركودات" value={barcodes} onChange={(e) => setBarcodes(e.target.value)} rows={3} placeholder="الصق الباركودات أو امسحها (سطر لكل توب)" className="w-full rounded-lg border p-2 text-sm" />
        ) : (
          <div className="grid gap-2 md:grid-cols-3">
            <div>
              <input aria-label="بحث خامة" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث عن الخامة (حرفان على الأقل)" className="w-full rounded-lg border p-2 text-sm" />
              <select aria-label="الخامة" value={itemId} onChange={(e) => setItemId(e.target.value)} className="mt-2 w-full rounded-lg border p-2 text-sm">
                <option value="">— اختر الخامة —</option>
                {items.map((i) => <option key={i.id} value={i.id}>{i.name}{displayItemCode(i.internal_code, i.supplier_code) ? ` — ${displayItemCode(i.internal_code, i.supplier_code)}` : ''}</option>)}
              </select>
            </div>
            <select aria-label="اللون" value={colorId} onChange={(e) => setColorId(e.target.value)} disabled={!itemId} className="h-10 rounded-lg border p-2 text-sm">
              <option value="">كل الألوان</option>
              {colors.map((c) => <option key={c.color_id} value={c.color_id}>{c.name_ar} {c.color_code ? `(${c.color_code})` : ''}</option>)}
            </select>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm font-bold">الوحدة الجديدة:</label>
          <select aria-label="الوحدة الجديدة" value={target} onChange={(e) => { setTarget(e.target.value as TargetUnit); setPreview(null); }} className="rounded-lg border p-2 text-sm">
            <option value="KG">كيلوغرام (من المتر)</option>
            <option value="METER">متر (من الكيلو)</option>
          </select>
          <button type="button" disabled={busy || (mode === 'class' && !itemId)} onClick={() => void runPreview()} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">معاينة</button>
        </div>
      </div>

      {msg && <div role="alert" className={`rounded-lg p-3 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{msg.text}{msg.list && <ul className="mt-1 list-disc pr-5">{msg.list.slice(0, 20).map((l) => <li key={l}>{l}</li>)}</ul>}</div>}

      {preview && (
        <div className="space-y-3 rounded-xl border bg-white p-4">
          <p className="text-sm font-bold">{live.length} توب للتغيير — {preview.blocked} عليها موانع — {preview.skipped} متجاهَل</p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="bg-slate-50 text-right">
                {['الباركود', 'الخامة/اللون', 'الوحدة والكمية الحالية', 'الوزن المسجّل', 'الطول المسجّل', 'التكلفة الحالية', 'القيمة الإجمالية', 'الكمية الجديدة', 'التكلفة بعد التحويل', 'سعر البيع المقترح', 'ملاحظات'].map((h) => <th key={h} className="p-2">{h}</th>)}
              </tr></thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.rollId} className={`border-t ${r.skipped ? 'text-slate-400' : r.blockers.length ? 'bg-rose-50' : ''}`}>
                    <td className="p-2 font-mono">{r.barcode || '—'}</td>
                    <td className="p-2">{r.itemName} {r.colorName ? `/ ${r.colorName}` : ''}</td>
                    <td className="p-2">{n(r.currentQty)} {unitLabel(r.currentUnit)}</td>
                    <td className="p-2">{n(r.recordedWeightKg)} كغ</td>
                    <td className="p-2">{n(r.recordedLengthM)} م</td>
                    <td className="p-2">{n(r.currentUnitCost, 4)} {r.currency ?? ''}/{unitLabel(r.currentUnit)}</td>
                    <td className="p-2">{n(r.totalValue, 2)}</td>
                    <td className="p-2">
                      {r.skipped ? '—' : (
                        <input aria-label={`الكمية الجديدة ${r.barcode}`} inputMode="decimal" className="w-24 rounded border p-1" placeholder={r.suggestedQty === null ? 'أدخلها' : String(r.suggestedQty)}
                          value={edits[r.rollId] ?? (r.newQty === null ? '' : String(r.newQty))}
                          onChange={(e) => setEdits((p) => ({ ...p, [r.rollId]: e.target.value }))} onBlur={() => void runPreview()} />
                      )} {!r.skipped && unitLabel(target === 'KG' ? 'KG' : 'METER')}
                    </td>
                    <td className="p-2">{n(r.newUnitCost, 4)}</td>
                    <td className="p-2">{n(r.newSalePrice, 4)}</td>
                    <td className="p-2">{r.skipped ?? [...r.blockers, ...r.warnings].join(' • ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input aria-label="سبب التغيير" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب التغيير (إلزامي)" className="min-w-64 flex-1 rounded-lg border p-2 text-sm" />
            <button type="button" disabled={!canApply} onClick={() => void apply()} className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white disabled:opacity-50">تأكيد التغيير</button>
          </div>
          {preview.blocked > 0 && <p className="text-sm text-rose-700">يوجد أتواب عليها موانع (حجز/مناقلة/جرد/حالة)؛ استبعدها أو عالجها ثم أعد المعاينة.</p>}
        </div>
      )}

      <div className="rounded-xl border bg-white p-4">
        <h2 className="mb-2 font-bold">سجل العمليات</h2>
        {!ops.length ? <p className="text-sm text-slate-500">لا عمليات بعد</p> : (
          <table className="w-full text-xs"><thead><tr className="bg-slate-50 text-right"><th className="p-2">التاريخ</th><th className="p-2">المستخدم</th><th className="p-2">إلى</th><th className="p-2">الأتواب</th><th className="p-2">السبب</th><th className="p-2">الحالة</th><th className="p-2" /></tr></thead>
            <tbody>{ops.map((o) => (
              <tr key={o.id} className="border-t">
                <td className="p-2">{fmtDateTime(new Date(o.created_at))}</td><td className="p-2">{o.user_name ?? '—'}</td>
                <td className="p-2">{o.target_unit === 'KG' ? 'كغ' : 'متر'}</td><td className="p-2">{String((o.summary as { rolls?: number }).rolls ?? '')}</td>
                <td className="p-2">{o.reason}</td><td className="p-2">{o.status === 'UNDONE' ? 'متراجَع عنها' : 'منفّذة'}</td>
                <td className="p-2">{o.status === 'APPLIED' && <button type="button" disabled={busy} onClick={() => void undo(o.id)} className="rounded border border-amber-300 px-2 py-1 font-bold text-amber-800">تراجع</button>}</td>
              </tr>))}</tbody></table>
        )}
      </div>
    </div>
  );
}
