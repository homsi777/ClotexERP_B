import React, { useEffect, useMemo, useState } from 'react';
import { tx } from '../../lib/orders/orderI18n';
import { X } from 'lucide-react';
import { listCartelaLabels, type CartelaLabelListItem } from '../../lib/api/cartelaApi';
import { listCartelaColors, type CartelaColorSwatchDto } from '../../lib/api/cartelaColorApi';
import { parseOrderBulkPaste } from '../../lib/orders/orderBulkPaste';

export interface BulkLine {
  materialName: string; dsamNumber: string; colorName: string; colorCode: string; qty: number;
  barcode?: string; cartelaSerial?: string;
}

/** إضافة جماعية لبنود الطلبية: عدة ألوان من كارتيلة بكمية موحّدة أو مختلفة، أو لصق من Excel مع معاينة. لا يحجز ولا يُنشئ شيئاً. */
export const OrderBulkAddDialog: React.FC<{ onClose: () => void; onAdd: (lines: BulkLine[]) => void }> = ({ onClose, onAdd }) => {
  const [mode, setMode] = useState<'cartela' | 'paste'>('cartela');
  const [search, setSearch] = useState('');
  const [list, setList] = useState<CartelaLabelListItem[]>([]);
  const [cartela, setCartela] = useState<CartelaLabelListItem | null>(null);
  const [colors, setColors] = useState<CartelaColorSwatchDto[]>([]);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [uniform, setUniform] = useState('');
  const [text, setText] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (mode !== 'cartela' || cartela) return;
    let stale = false;
    const h = setTimeout(() => {
      void listCartelaLabels(search).then((r) => { if (!stale) setList(r.slice(0, 30)); }).catch((e) => setErr(String(e)));
    }, 250);
    return () => { stale = true; clearTimeout(h); };
  }, [mode, search, cartela]);

  const pick = async (c: CartelaLabelListItem) => {
    setCartela(c); setErr('');
    try { setColors(await listCartelaColors(c.id)); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذر تحميل الألوان'); }
  };
  const applyUniform = () => { if (Number(uniform) > 0) setQty(Object.fromEntries(colors.map((c) => [c.id, uniform]))); };
  const picked = colors.filter((c) => Number(qty[c.id]) > 0);
  const total = picked.reduce((n, c) => n + Number(qty[c.id]), 0);

  const parsed = useMemo(() => parseOrderBulkPaste(text), [text]);
  const okRows = parsed.filter((r) => !r.error && !r.duplicate);

  const submit = () => {
    if (mode === 'cartela' && cartela) {
      onAdd(picked.map((c) => ({
        materialName: cartela.title || cartela.art_code, dsamNumber: cartela.design_no || cartela.art_code,
        colorName: c.name_ar, colorCode: c.color_code, qty: Number(qty[c.id]), barcode: c.barcode_code, cartelaSerial: cartela.serial_no,
      })));
    } else onAdd(okRows.map((r) => ({ materialName: r.materialName, dsamNumber: r.dsamNumber, colorName: r.colorName, colorCode: r.colorCode, qty: r.qty })));
    onClose();
  };
  const disabled = mode === 'cartela' ? !picked.length : !okRows.length;
  const tab = (m: typeof mode, label: string) => (
    <button type="button" onClick={() => setMode(m)} className={`rounded-lg px-3 py-1.5 text-sm font-bold ${mode === m ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{label}</button>
  );
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" dir="rtl" data-testid="order-bulk-add">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-2xl bg-white p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-lg font-bold">{tx('إضافة بنود دفعة واحدة')}</h3>
          <button type="button" onClick={onClose}><X className="h-5 w-5" /></button>
        </div>
        <div className="mb-3 flex gap-2">{tab('cartela', tx('من كارتيلة (عدة ألوان)'))}{tab('paste', tx('لصق من Excel'))}</div>
        {err && <div className="mb-2 rounded bg-rose-50 p-2 text-sm text-rose-700">{err}</div>}

        {mode === 'cartela' && !cartela && (
          <div>
            <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tx('ابحث برقم الكارتيلة أو الخامة أو الدسان أو الباركود')}
              className="mb-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <ul className="max-h-72 divide-y overflow-auto rounded-lg border">
              {list.map((c) => (
                <li key={c.id}><button type="button" onClick={() => void pick(c)} className="flex w-full justify-between px-3 py-2 text-right text-sm hover:bg-slate-50">
                  <span>{c.title || c.art_code} <span className="text-slate-400">· {c.design_no || c.art_code}</span></span>
                  <span className="text-xs text-slate-500">{c.serial_no} · {c.color_count ?? 0} {tx('لون')}</span></button></li>
              ))}
              {!list.length && <li className="px-3 py-6 text-center text-sm text-slate-400">{tx('لا نتائج')}</li>}
            </ul>
          </div>
        )}

        {mode === 'cartela' && cartela && (
          <div>
            <div className="mb-2 flex items-center justify-between text-sm">
              <b>{cartela.title || cartela.art_code} · {cartela.design_no || cartela.art_code} · {cartela.serial_no}</b>
              <button type="button" className="text-indigo-700" onClick={() => { setCartela(null); setColors([]); setQty({}); }}>{tx('تغيير الكارتيلة')}</button>
            </div>
            <div className="mb-2 flex items-center gap-2 text-sm">
              <input value={uniform} onChange={(e) => setUniform(e.target.value)} type="number" min="0" placeholder={tx('كمية موحّدة')} className="w-32 rounded-lg border px-2 py-1.5" />
              <button type="button" onClick={applyUniform} className="rounded-lg border px-3 py-1.5">{tx('تطبيق على كل الألوان')}</button>
              <span className="mr-auto text-xs text-slate-500">{tx('الإجمالي:')} {Math.round(total * 100) / 100} {tx('م (')}{picked.length} {tx('لون)')}</span>
            </div>
            <div className="max-h-72 overflow-auto rounded-lg border">
              {colors.map((c) => (
                <label key={c.id} className="flex items-center gap-3 border-b px-3 py-1.5 text-sm last:border-0">
                  <span className="w-20 font-mono text-xs text-slate-500">{c.color_code}</span>
                  <span className="flex-1">{c.name_ar}</span>
                  <input type="number" min="0" value={qty[c.id] ?? ''} onChange={(e) => setQty((p) => ({ ...p, [c.id]: e.target.value }))}
                    placeholder={tx('الكمية (م)')} className="w-28 rounded-lg border px-2 py-1" />
                </label>
              ))}
              {!colors.length && <div className="px-3 py-6 text-center text-sm text-slate-400">{tx('لا ألوان لهذه الكارتيلة')}</div>}
            </div>
          </div>
        )}

        {mode === 'paste' && (
          <div>
            <p className="mb-1 text-xs text-slate-500">{tx('الأعمدة بالترتيب: الخامة، الدسان، اللون، كود اللون، الكمية. انسخها من Excel والصقها هنا.')}</p>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} data-testid="bulk-paste-text"
              className="w-full rounded-lg border border-slate-300 p-2 font-mono text-xs" />
            {!!parsed.length && (
              <table className="mt-2 w-full text-xs">
                <thead><tr className="text-slate-500"><th className="text-right">{tx('الخامة')}</th><th className="text-right">{tx('الدسان')}</th><th className="text-right">{tx('اللون')}</th><th className="text-right">{tx('الكود')}</th><th className="text-right">{tx('الكمية')}</th><th /></tr></thead>
                <tbody>{parsed.map((r, i) => (
                  <tr key={i} className={r.error ? 'bg-rose-50' : r.duplicate ? 'bg-amber-50' : ''}>
                    <td>{r.materialName}</td><td>{r.dsamNumber}</td><td>{r.colorName}</td><td>{r.colorCode}</td><td>{r.qty}</td>
                    <td className="text-rose-700">{r.error ?? (r.duplicate ? tx('مكرر — سيُتجاهل') : '')}</td></tr>
                ))}</tbody>
              </table>
            )}
            {!!parsed.length && <div className="mt-1 text-xs text-slate-500">{okRows.length} {tx('صالح من')} {parsed.length}{tx('. الصفوف الخاطئة والمكررة لا تُضاف.')}</div>}
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">{tx('إلغاء')}</button>
          <button type="button" disabled={disabled} onClick={submit} data-testid="bulk-add-confirm"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{tx('إضافة للطلبية')}</button>
        </div>
      </div>
    </div>
  );
};
