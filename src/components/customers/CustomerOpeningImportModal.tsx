import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, Loader2, X } from 'lucide-react';
import { importCustomerOpeningBalances, IMPORT_STATUS_LABEL, type CustomersImportResult, type CustomersImportRow } from '../../lib/api/openingBalancesApi';
import { useCurrencyWithBranchDefault } from '../../hooks/useDefaultCurrency';
import { todayYmd } from '../../lib/businessDate';
import { DateInput } from '../common/DateInput';

const toNum = (v: unknown): number => {
  const s = String(v ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[,\s٬]/g, '').replace('٫', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

/** يقرأ أول ورقة: عمود الاسم + عمود رصيد (مدين/دائن/رصيد) أو عمودا مدين ودائن. بدون أي تعديل على ملف المستخدم. */
async function parseFile(file: File, defaultSide: 'DEBIT' | 'CREDIT' = 'DEBIT'): Promise<CustomersImportRow[]> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (!grid.length) return [];
  const header = grid[0].map((h) => String(h ?? '').toLowerCase());
  const find = (re: RegExp) => header.findIndex((h) => re.test(h));
  let nameCol = find(/اسم|حساب|عميل|زبون|name|customer/);
  if (nameCol < 0) nameCol = 0;
  const debitCol = find(/مدين|debit/);
  const creditCol = find(/دائن|credit/);
  let balCol = find(/رصيد|balance|مبلغ|amount/);
  const out: CustomersImportRow[] = [];
  for (const row of grid.slice(1)) {
    const name = String(row[nameCol] ?? '').trim();
    if (!name) continue;
    let amount = NaN;
    let side: 'DEBIT' | 'CREDIT' = 'DEBIT';
    if (debitCol >= 0 && creditCol >= 0 && debitCol !== creditCol) {
      const d = toNum(row[debitCol]) || 0, c = toNum(row[creditCol]) || 0;
      amount = d - c; // الصافي
      if (amount < 0) { side = 'CREDIT'; amount = -amount; }
    } else {
      if (balCol < 0) balCol = debitCol >= 0 ? debitCol : creditCol >= 0 ? creditCol : Math.min(1, row.length - 1);
      const base = creditCol >= 0 && balCol === creditCol ? 'CREDIT' : debitCol >= 0 && balCol === debitCol ? 'DEBIT' : defaultSide;
      amount = toNum(row[balCol]);
      side = base;
      if (Number.isFinite(amount) && amount < 0) { side = base === 'DEBIT' ? 'CREDIT' : 'DEBIT'; amount = -amount; }
    }
    out.push({ name, amount, side });
  }
  return out;
}

export const CustomerOpeningImportModal: React.FC<{ open: boolean; onClose: () => void; onImported?: () => void; partyKind?: 'CUSTOMER' | 'SUPPLIER' }> = ({ open, onClose, onImported, partyKind = 'CUSTOMER' }) => {
  const isSupplier = partyKind === 'SUPPLIER';
  const noun = isSupplier ? 'مورد' : 'زبون';
  const nouns = isSupplier ? 'الموردين' : 'الزبائن';
  const [currency, setCurrency] = useCurrencyWithBranchDefault<string>();
  const [asOf, setAsOf] = useState(todayYmd());
  const [createMissing, setCreateMissing] = useState(true);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<CustomersImportRow[]>([]);
  const [preview, setPreview] = useState<CustomersImportResult | null>(null);
  const [done, setDone] = useState<CustomersImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const reset = () => { setRows([]); setPreview(null); setDone(null); setFileName(''); setErr(''); };
  const runPreview = async (r: CustomersImportRow[] = rows) => {
    if (!r.length) return;
    setBusy(true); setErr(''); setDone(null);
    try { setPreview(await importCustomerOpeningBalances({ currencyCode: currency, asOfDate: asOf, createMissing, dryRun: true, fileName, rows: r }, partyKind)); }
    catch (e) { setErr(e instanceof Error ? e.message : 'تعذّرت المعاينة'); }
    finally { setBusy(false); }
  };
  const onFile = async (f: File | null) => {
    if (!f) return;
    reset(); setFileName(f.name); setBusy(true);
    try {
      const parsed = await parseFile(f, isSupplier ? 'CREDIT' : 'DEBIT'); // أرصدة الموردين الافتراضية دائنة (نحن مدينون لهم)
      if (!parsed.length) { setErr('لا توجد أسطر في الملف'); return; }
      setRows(parsed);
      await runPreview(parsed);
    } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّرت قراءة الملف'); }
    finally { setBusy(false); }
  };
  const apply = async () => {
    if (!preview || busy) return;
    if (!window.confirm(`تأكيد تسجيل أرصدة افتتاحية لـ ${preview.totals.ready + preview.totals.toCreate} ${noun} بعملة ${currency} بتاريخ ${asOf}؟ لا سندات ولا حركات تُنشأ.`)) return;
    setBusy(true); setErr('');
    try { const r = await importCustomerOpeningBalances({ currencyCode: currency, asOfDate: asOf, createMissing, dryRun: false, fileName, rows }, partyKind); setDone(r); setPreview(null); onImported?.(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر الاستيراد'); }
    finally { setBusy(false); }
  };
  const shown = done ?? preview;
  const fmt = (n: number) => n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const importable = useMemo(() => (preview ? preview.totals.ready + preview.totals.toCreate : 0), [preview]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" data-testid="opening-import-modal">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl" dir="rtl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <div>
            <h3 className="font-bold text-slate-900">استيراد أرصدة افتتاحية لـ{nouns} من Excel</h3>
            <p className="text-xs text-slate-500">عمود الاسم وعمود الرصيد فقط — بلا سندات ولا حركات سابقة. الملف كما هو دون تعديل.</p>
          </div>
          <button type="button" onClick={() => { reset(); onClose(); }} aria-label="إغلاق"><X className="h-5 w-5 text-slate-400" /></button>
        </div>
        <div className="space-y-3 overflow-auto p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs font-bold text-slate-600">العملة
              <input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} list="ob-currencies" dir="ltr" data-testid="opening-import-currency"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <datalist id="ob-currencies">{['USD', 'EGP', 'TRY', 'SYP', 'EUR', 'SAR', 'AED'].map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label className="text-xs font-bold text-slate-600">تاريخ الرصيد الافتتاحي
              <DateInput value={asOf} onChange={(e) => setAsOf(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <label className="flex items-end gap-2 pb-2 text-sm text-slate-700">
              <input type="checkbox" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} /> إنشاء {nouns} غير الموجودين
            </label>
          </div>
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/40 p-4 text-sm font-bold text-emerald-800">
            <FileSpreadsheet className="h-5 w-5" />
            {fileName || 'اختر ملف Excel (أول ورقة: اسم الحساب + الرصيد)'}
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" data-testid="opening-import-file" onChange={(e) => void onFile(e.target.files?.[0] ?? null)} />
          </label>
          {busy && <p className="text-sm text-slate-500"><Loader2 className="ml-1 inline h-4 w-4 animate-spin" />جارٍ المعالجة…</p>}
          {err && <p className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700">{err}</p>}
          {shown && (
            <div className="space-y-2" data-testid="opening-import-result">
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <span className="rounded-full bg-slate-100 px-3 py-1">الأسطر {shown.totals.rows}</span>
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-emerald-800">{done ? 'سُجِّل' : 'سيُسجَّل'} {shown.totals.ready + shown.totals.toCreate} (جدد {shown.totals.toCreate})</span>
                <span className="rounded-full bg-amber-100 px-3 py-1 text-amber-800">يُتخطّى {shown.totals.skipped}</span>
                <span className="rounded-full bg-indigo-100 px-3 py-1 text-indigo-800">مدين {fmt(shown.totals.debit)} {shown.totals.currency}</span>
                {shown.totals.credit > 0 && <span className="rounded-full bg-violet-100 px-3 py-1 text-violet-800">دائن {fmt(shown.totals.credit)} {shown.totals.currency}</span>}
              </div>
              <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-slate-600"><tr><th className="p-2 text-right">#</th><th className="p-2 text-right">الحساب</th><th className="p-2 text-right">الرصيد</th><th className="p-2 text-right">الحالة</th></tr></thead>
                  <tbody>
                    {shown.lines.map((l) => (
                      <tr key={l.index} className={`border-t border-slate-100 ${l.status.startsWith('SKIP') ? 'bg-amber-50/50 text-slate-500' : ''}`}>
                        <td className="p-2">{l.index}</td><td className="p-2 font-bold">{l.name}</td>
                        <td className="p-2 font-mono" dir="ltr">{fmt(l.amount)} {l.side === 'CREDIT' ? 'دائن' : 'مدين'}</td>
                        <td className="p-2 text-xs">{IMPORT_STATUS_LABEL[l.status]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-white px-5 py-3">
          <button type="button" onClick={() => void runPreview()} disabled={busy || !rows.length} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">إعادة المعاينة</button>
          <div className="flex gap-2">
            <button type="button" onClick={() => { reset(); onClose(); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">{done ? 'تم — إغلاق' : 'إلغاء'}</button>
            {!done && <button type="button" onClick={() => void apply()} disabled={busy || importable === 0} data-testid="opening-import-confirm"
              className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">تأكيد تسجيل الأرصدة ({importable})</button>}
          </div>
        </div>
      </div>
    </div>
  );
};
