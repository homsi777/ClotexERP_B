import React, { useMemo, useState } from 'react';
import { Eye, Loader2, Printer, VolumeX, X } from 'lucide-react';
import type { FabricRollDto } from '../../lib/api/fabricRollsApi';
import {
  loadCartelaColorPrintSettings,
  normalizeCartelaColorPrintSettings,
  stripPageHeightMm,
  stripPageWidthMm,
} from '../../lib/cartela/cartelaColorPrintSettings';
import {
  buildCartelaColorInventoryPreviewHtml,
  buildCartelaColorInventoryRowsHtml,
  chunkCartelaColorCells,
  type CartelaColorInventoryCell,
} from '../../lib/printing/renderCartelaColorBarcode';
import { canUseSilentLabelPrinting, getPrintAdapter } from '../../lib/printing/printAdapters';
import { useElectronSettings } from '../../lib/electron/useElectronSettings';
import { useToast } from '../NonBlockingToast';

export interface ColorInventoryGroup { key: string; code: string; label: string; quantity: number; unit: 'm' | 'kg'; rolls: number }

/**
 * يجمّع أتواب نتيجة «استعلام عن خامة» لكل (خامة، لون، وحدة): الأمتار للأتواب بالطول، والكيلو للمُدخلة بالوزن.
 * لا خلط بين ألوان خامات/كارتيلات مختلفة ولا بين وحدات القياس.
 */
export function groupColorInventory(rolls: FabricRollDto[]): ColorInventoryGroup[] {
  const map = new Map<string, ColorInventoryGroup>();
  for (const r of rolls) {
    const byWeight = r.entry_basis === 'WEIGHT';
    const qty = byWeight ? Number.parseFloat(r.actual_weight_kg ?? '0') || 0 : Number.parseFloat(r.length_m ?? '0') || 0;
    if (!(qty > 0)) continue;
    const code = String(r.color_code ?? '').trim();
    if (!code) continue; // بلا كود لون لا ستيكر
    const unit: 'm' | 'kg' = byWeight ? 'kg' : 'm';
    const key = `${r.item_id}|${r.color_id ?? code}|${unit}`;
    const g = map.get(key) ?? { key, code, label: r.color_name_ar || r.color_name_tr || code, quantity: 0, unit, rolls: 0 };
    g.quantity += qty;
    g.rolls += 1;
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }) || a.unit.localeCompare(b.unit));
}

/** يوزّع الألوان بالتتابع على ثلاثة أعمدة مع تكرار كل لون بعدد نسخه. */
export function buildInventoryCells(groups: ColorInventoryGroup[], copies: Record<string, number>, selected: Set<string>): CartelaColorInventoryCell[] {
  const cells: CartelaColorInventoryCell[] = [];
  for (const g of groups) {
    if (!selected.has(g.key)) continue;
    const n = Math.max(0, Math.min(99, Math.floor(copies[g.key] ?? 1)));
    for (let i = 0; i < n; i += 1) cells.push({ code: g.code, quantity: g.quantity, unit: g.unit });
  }
  return cells;
}

export const ColorInventoryStickersModal: React.FC<{ rolls: FabricRollDto[]; onClose: () => void }> = ({ rolls, onClose }) => {
  const { showToast } = useToast();
  const { settings: electronSettings } = useElectronSettings();
  const canSilent = canUseSilentLabelPrinting({
    silentLabelPrintingEnabled: electronSettings?.silentLabelPrintingEnabled,
    defaultLabelPrinterName: electronSettings?.defaultLabelPrinterName,
  });
  // نفس إعدادات طباعة أكواد الألوان المحفوظة للمستخدم (المقاس والفراغات والخط) دون تعديل أو إعادة بناء
  const settings = useMemo(() => normalizeCartelaColorPrintSettings(loadCartelaColorPrintSettings()), []);
  const groups = useMemo(() => groupColorInventory(rolls), [rolls]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(groups.map((g) => g.key)));
  const [copies, setCopies] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<'dialog' | 'silent' | null>(null);

  const cells = useMemo(() => buildInventoryCells(groups, copies, selected), [groups, copies, selected]);
  const rows = useMemo(() => chunkCartelaColorCells(cells), [cells]);
  const previewHtml = useMemo(() => buildCartelaColorInventoryPreviewHtml(rows, settings), [rows, settings]);
  const pageWidth = stripPageWidthMm(settings);
  const pageHeight = stripPageHeightMm(settings);
  const allSelected = groups.length > 0 && groups.every((g) => selected.has(g.key));

  const runPrint = async (mode: 'dialog' | 'silent') => {
    if (!cells.length) { showToast({ type: 'warning', message: 'اختر لوناً واحداً على الأقل' }); return; }
    setBusy(mode);
    try {
      const result = await getPrintAdapter().print(buildCartelaColorInventoryRowsHtml(rows, settings), {
        pageSize: 'label', widthMm: pageWidth, heightMm: pageHeight, copies: 1, silent: mode === 'silent',
        printerName: mode === 'silent' ? electronSettings?.defaultLabelPrinterName || undefined : undefined,
      });
      showToast({ type: result.ok ? 'success' : 'error', message: result.ok ? `أُرسل للطباعة: ${cells.length} ستيكر في ${rows.length} صف` : result.error || 'تعذّرت الطباعة' });
      if (result.ok) onClose();
    } catch (e) {
      showToast({ type: 'error', message: e instanceof Error ? e.message : 'تعذّرت الطباعة' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4" dir="rtl" data-testid="color-inventory-modal">
      <div className="flex max-h-[95vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-emerald-50 px-5 py-4">
          <div>
            <h4 className="font-bold text-slate-900">طباعة ستيكر جرد الألوان</h4>
            <p className="mt-0.5 text-xs text-slate-500">
              كود اللون المختصر + إجمالي المتوفر + الوحدة · ثلاثة ستيكرات بالصف · نفس إعدادات طباعة أكواد الألوان ({settings.cellWidthMm}×{settings.cellHeightMm} مم)
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="إغلاق"><X className="h-5 w-5 text-slate-400" /></button>
        </div>
        <div className="space-y-3 overflow-auto p-5">
          {groups.length === 0 ? (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">لا توجد ألوان بكود وكمية متوفرة في نتيجة الاستعلام الحالية.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <label className="flex items-center gap-2 font-bold text-slate-700">
                  <input type="checkbox" checked={allSelected} onChange={(e) => setSelected(e.target.checked ? new Set(groups.map((g) => g.key)) : new Set())} data-testid="color-inventory-all" />
                  تحديد الكل
                </label>
                <span className="text-xs text-slate-500">{selected.size} من {groups.length} لوناً · {cells.length} ستيكر</span>
              </div>
              <div className="max-h-56 overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-slate-600"><tr><th className="w-8 p-2" /><th className="p-2 text-right">كود اللون</th><th className="p-2 text-right">اللون</th><th className="p-2 text-right">الأتواب</th><th className="p-2 text-right">المتوفر</th><th className="p-2 text-right">النسخ</th></tr></thead>
                  <tbody>
                    {groups.map((g) => (
                      <tr key={g.key} className="border-t border-slate-100">
                        <td className="p-2"><input type="checkbox" aria-label={`تحديد ${g.code}`} checked={selected.has(g.key)} onChange={(e) => setSelected((prev) => { const n = new Set(prev); if (e.target.checked) n.add(g.key); else n.delete(g.key); return n; })} /></td>
                        <td className="p-2 font-mono font-bold" dir="ltr">{g.code}</td>
                        <td className="p-2">{g.label}</td>
                        <td className="p-2">{g.rolls}</td>
                        <td className="p-2 font-mono font-bold" dir="ltr">{g.unit} {g.quantity.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td className="p-2"><input type="number" min={0} max={99} value={copies[g.key] ?? 1} onChange={(e) => setCopies((prev) => ({ ...prev, [g.key]: Number(e.target.value) }))} className="w-16 rounded-lg border border-slate-300 px-2 py-1 text-sm" dir="ltr" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-100 p-3">
                <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-600"><Eye className="h-3.5 w-3.5" />معاينة ({rows.length} صف)</p>
                <iframe title="color-inventory-preview" srcDoc={previewHtml} className="min-h-[120px] w-full border-0 bg-white" style={{ height: '200px' }} />
              </div>
            </>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">إلغاء</button>
          {canSilent && (
            <button type="button" onClick={() => void runPrint('silent')} disabled={!!busy || !cells.length} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 px-4 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50">
              {busy === 'silent' ? <Loader2 className="h-4 w-4 animate-spin" /> : <VolumeX className="h-4 w-4" />}طباعة صامتة
            </button>
          )}
          <button type="button" onClick={() => void runPrint('dialog')} disabled={!!busy || !cells.length} data-testid="color-inventory-print" className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
            {busy === 'dialog' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}طباعة
          </button>
        </div>
      </div>
    </div>
  );
};
