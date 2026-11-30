import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BASIS_LABEL, createInvoices, excludeBilling, listBilling, listInvoices, priceBilling, UNIT_LABEL, voidInvoice,
  type BillingLine, type ServiceInvoice,
} from '../../lib/api/externalMfgApi';
import { SUPPORTED_CURRENCIES } from '../../lib/currency';

const nf = (n: unknown, d = 2) => (n == null ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const STATUS: Record<string, { t: string; c: string }> = { PENDING: { t: 'بانتظار التسعير', c: 'bg-amber-100 text-amber-800' }, PRICED: { t: 'مسعّر', c: 'bg-sky-100 text-sky-800' }, INVOICED: { t: 'مفوتر', c: 'bg-emerald-100 text-emerald-800' }, EXCLUDED: { t: 'مستبعد', c: 'bg-slate-200 text-slate-700' } };
const LEGACY_STATUS: Record<string, string> = { UNBILLED: 'غير مفوترة', PARTIAL: 'مفوترة جزئياً', FULL: 'مفوترة بالكامل', UNKNOWN: 'غير معروفة' };
interface Edit { price: string; cur: string; qty: string; reason: string; save: boolean }

/** مصنعيات بانتظار التسعير: الاستلامات المخزنية المعتمدة غير المفوترة، تسعير كل خدمة بشكل مستقل، ثم الفوترة (جزئية/متعددة) بفاتورة المورد. */
export const ExternalBilling = () => {
  const [lines, setLines] = useState<BillingLine[]>([]), [invoices, setInvoices] = useState<ServiceInvoice[]>([]);
  const [status, setStatus] = useState(''), [search, setSearch] = useState(''), [supplierId, setSupplierId] = useState('');
  const [edit, setEdit] = useState<Record<string, Edit>>({}), [sel, setSel] = useState<Set<string>>(new Set());
  const [inv, setInv] = useState({ no: '', date: new Date().toISOString().slice(0, 10), notes: '', attachments: '', ack: false });
  const [tab, setTab] = useState<'lines' | 'invoices'>('lines'), [err, setErr] = useState(''), [ok, setOk] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setErr('');
    try { setLines(await listBilling({ status, search, supplierId })); setInvoices(await listInvoices(supplierId || undefined)); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التحميل'); }
  }, [status, search, supplierId]);
  useEffect(() => { const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [load]);

  const suppliers = useMemo(() => [...new Map(lines.map((l) => [l.supplier_id, l.supplier_name])).entries()], [lines]);
  const ed = (l: BillingLine): Edit => edit[l.id] ?? { price: l.unit_price != null ? String(l.unit_price) : l.suggested_price != null ? String(l.suggested_price) : '', cur: l.currency_code ?? l.suggested_currency ?? 'USD', qty: String(l.billable_qty), reason: l.override_reason ?? '', save: false };
  const setE = (l: BillingLine, p: Partial<Edit>) => setEdit((e) => ({ ...e, [l.id]: { ...ed(l), ...p } }));
  const act = async (fn: () => Promise<unknown>, msg: string) => { setBusy(true); setErr(''); setOk(''); try { await fn(); setOk(msg); setEdit({}); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التنفيذ'); } finally { setBusy(false); } };
  const priceable = lines.filter((l) => l.status === 'PENDING' || l.status === 'PRICED');
  const priceSel = () => act(() => priceBilling(priceable.filter((l) => sel.has(l.id)).map((l) => { const e = ed(l); const q = Number(e.qty); return { id: l.id, unitPrice: Number(e.price), currencyCode: e.cur, ...(q !== l.billable_qty ? { billableQty: q, overrideReason: e.reason } : {}), saveAsSupplierPrice: e.save }; })), 'تم تسعير البنود المحددة');
  const selected = lines.filter((l) => sel.has(l.id));
  const invoicable = selected.filter((l) => l.status === 'PRICED');
  const totals = useMemo(() => { const m = new Map<string, number>(); for (const l of invoicable) m.set(l.currency_code!, (m.get(l.currency_code!) ?? 0) + Number(l.total)); return [...m]; }, [invoicable]);
  const oneSupplier = new Set(invoicable.map((l) => l.supplier_id)).size === 1;
  const unknownLegacy = invoicable.some((l) => l.legacy_billing_status === 'UNKNOWN');
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const createInv = () => act(async () => { const r = await createInvoices({ supplierId: invoicable[0].supplier_id, supplierInvoiceNo: inv.no, supplierInvoiceDate: inv.date, lineIds: invoicable.map((l) => l.id), notes: inv.notes || undefined, attachments: inv.attachments.split('\n').map((x) => x.trim()).filter(Boolean), acknowledgeUnknownBilling: inv.ack }); setSel(new Set()); setOk(`أُنشئت ${r.length} فاتورة: ${r.map((x) => `${x.invoiceNo} (${nf(x.total)} ${x.currency})`).join(' · ')}`); }, '');

  return <div className="mx-auto max-w-[1400px] space-y-4" dir="rtl">
    <h1 className="text-2xl font-black text-slate-900">مصنعيات بانتظار التسعير والفوترة</h1>
    <p className="text-sm text-slate-600">تظهر هنا الخدمات المنفذة بعد اعتماد الاستلام المخزني، بكمياتها من الاستلام التفصيلي دون إعادة إدخال. عدم اكتمال التسعير لا يمنع الاستلام المخزني. تعديل الكمية المستحقة يتطلب سبباً ولا يغيّر الكمية المخزنية.</p>
    <div className="flex flex-wrap gap-1 border-b">{([['lines', 'بنود الخدمات'], ['invoices', 'فواتير الخدمات']] as const).map(([k, l]) => <button key={k} type="button" onClick={() => setTab(k)} className={`rounded-t-lg px-4 py-2 text-sm font-black ${tab === k ? 'bg-indigo-600 text-white' : 'hover:bg-slate-100'}`}>{l}</button>)}</div>
    {err && <div role="alert" className="rounded-lg bg-rose-50 p-2 text-sm font-bold text-rose-700">{err}</div>}
    {ok && <div role="status" className="rounded-lg bg-emerald-50 p-2 text-sm font-bold text-emerald-700">{ok}</div>}

    {tab === 'lines' && <>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 text-sm">
        <input className="min-w-48 flex-1 rounded border p-2" placeholder="بحث: إرسالية / مورد / ورقة المورد / خامة" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="rounded border p-2" aria-label="المورد" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">كل الموردين</option>{suppliers.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
        <select className="rounded border p-2" aria-label="الحالة" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">كل الحالات</option><option value="PENDING">بانتظار التسعير</option><option value="PRICED">مسعّر غير مفوتر</option><option value="INVOICED">مفوتر</option><option value="EXCLUDED">مستبعد</option></select>
        <button type="button" className="rounded border px-3 py-2 font-bold" onClick={() => setSel(new Set(priceable.map((l) => l.id)))}>تحديد غير المفوتر</button>
        <button type="button" className="rounded border px-3 py-2 font-bold" onClick={() => setSel(new Set())}>مسح</button>
      </div>
      <div className="overflow-auto rounded-xl border bg-white"><table className="w-full min-w-[1500px] text-xs">
        <thead className="sticky top-0 bg-slate-50"><tr><th className="p-2" /><th className="p-2 text-right">المرجع</th><th className="p-2 text-right">المورد / ورقته</th><th className="p-2 text-right">الخدمة</th><th className="p-2 text-right">الخامة</th><th className="p-2">مرسل</th><th className="p-2">مستلم</th><th className="p-2">مقبول</th><th className="p-2">معيب</th><th className="p-2">وحدة / أساس</th><th className="p-2">الكمية المستحقة</th><th className="p-2">المقترح من دليل المورد</th><th className="p-2">السعر الفعلي</th><th className="p-2">العملة</th><th className="p-2">الإجمالي</th><th className="p-2">الحالة</th></tr></thead>
        <tbody>{lines.map((l) => { const e = ed(l); const editable = l.status === 'PENDING' || l.status === 'PRICED'; const total = Number(e.qty) * Number(e.price);
          return <tr key={l.id} className={`border-t align-top ${sel.has(l.id) ? 'bg-indigo-50' : ''}`}>
            <td className="p-2"><input type="checkbox" aria-label={`تحديد ${l.service_name}`} disabled={l.status === 'EXCLUDED' && false} checked={sel.has(l.id)} onChange={() => toggle(l.id)} /></td>
            <td className="p-2"><Link className="font-mono font-bold text-indigo-700" to={`/purchases/external-jobs/${l.job_id}`}>{l.job_no}</Link>{l.job_kind === 'LEGACY_RECEIPT' && <div className="text-[10px] text-slate-500">مرحّل{l.legacy_dispatch_no ? ` — إرسال قديم ${l.legacy_dispatch_no}` : ''}<br />فوترة سابقة: <b className={l.legacy_billing_status === 'UNKNOWN' ? 'text-rose-700' : ''}>{LEGACY_STATUS[l.legacy_billing_status ?? ''] ?? '—'}</b></div>}</td>
            <td className="p-2">{l.supplier_name}<div className="font-mono text-[10px] text-slate-500">{l.supplier_paper_no}</div></td>
            <td className="p-2 font-bold">{l.service_name}</td><td className="p-2">{l.item_name ?? '—'}<div className="font-mono text-[10px] text-slate-500">{l.item_code}</div></td>
            <td className="p-2 text-center font-mono">{l.sent_qty != null ? nf(l.sent_qty, 1) : '—'}</td><td className="p-2 text-center font-mono">{nf(l.received_qty, 1)}</td><td className="p-2 text-center font-mono">{nf(l.accepted_qty, 1)}</td><td className="p-2 text-center font-mono text-rose-700">{nf(l.defective_qty, 1)}</td>
            <td className="p-2 text-center">{UNIT_LABEL[l.pricing_unit]}<div className="text-[10px] text-slate-500">{BASIS_LABEL[l.billing_basis]}</div></td>
            <td className="p-2">{editable ? <><input type="number" min="0" step="0.001" aria-label="الكمية المستحقة" className="w-24 rounded border p-1 font-mono" value={e.qty} onChange={(ev) => setE(l, { qty: ev.target.value })} />{Number(e.qty) !== l.billable_qty && <input placeholder="سبب الاختلاف (مطلوب)" className="mt-1 w-full rounded border border-amber-400 p-1" value={e.reason} onChange={(ev) => setE(l, { reason: ev.target.value })} />}</> : <span className="font-mono">{nf(l.billable_qty, 1)}</span>}{l.override_reason && <div className="text-[10px] text-amber-700">معدّلة: {l.override_reason}</div>}</td>
            <td className="p-2 text-center font-mono">{l.suggested_price != null ? `${nf(l.suggested_price, 4)} ${l.suggested_currency}` : <span className="text-slate-400">لا سعر بالدليل</span>}</td>
            <td className="p-2">{editable ? <><input type="number" min="0" step="0.0001" aria-label="السعر الفعلي" className="w-24 rounded border p-1 font-mono" value={e.price} onChange={(ev) => setE(l, { price: ev.target.value })} /><label className="mt-1 flex items-center gap-1 text-[10px]"><input type="checkbox" checked={e.save} onChange={(ev) => setE(l, { save: ev.target.checked })} />حفظه كسعر المورد</label></> : <span className="font-mono">{nf(l.unit_price, 4)}</span>}</td>
            <td className="p-2">{editable ? <select aria-label="العملة" className="rounded border p-1" value={e.cur} onChange={(ev) => setE(l, { cur: ev.target.value })}>{SUPPORTED_CURRENCIES.map((c) => <option key={c.code}>{c.code}</option>)}</select> : l.currency_code}</td>
            <td className="p-2 text-center font-mono font-bold">{editable ? (Number.isFinite(total) ? nf(total) : '—') : nf(l.total)}</td>
            <td className="p-2 text-center"><span className={`rounded px-2 py-0.5 text-[10px] font-bold ${STATUS[l.status].c}`}>{STATUS[l.status].t}</span>{l.invoice_no && <div className="font-mono text-[10px]">{l.invoice_no}</div>}{l.exclude_note && <div className="text-[10px] text-slate-500">{l.exclude_note}</div>}</td>
          </tr>; })}
          {!lines.length && <tr><td colSpan={16} className="p-6 text-center text-slate-500">لا مصنعيات بانتظار التسعير.</td></tr>}</tbody></table></div>

      {sel.size > 0 && <div className="sticky bottom-2 space-y-2 rounded-xl border-2 border-indigo-400 bg-white p-3 text-sm shadow-lg">
        <div className="flex flex-wrap items-center gap-2"><b>{sel.size} بند محدد</b>
          <button type="button" disabled={busy} onClick={() => void priceSel()} className="rounded-lg bg-indigo-600 px-4 py-2 font-black text-white disabled:opacity-50">تسعير المحدد (كل بند بسعره)</button>
          <button type="button" disabled={busy} onClick={() => { const note = window.prompt('سبب الاستبعاد (مفوتر سابقاً بالبرنامج القديم مثلاً):'); if (note) void act(() => excludeBilling([...sel], true, note), 'تم الاستبعاد'); }} className="rounded-lg border px-3 py-2 font-bold">استبعاد (مفوتر سابقاً)</button>
          <button type="button" disabled={busy} onClick={() => void act(() => excludeBilling([...sel], false, ''), 'أُعيدت للانتظار')} className="rounded-lg border px-3 py-2 font-bold">إعادة المستبعد للانتظار</button>
        </div>
        {invoicable.length > 0 && <div className="flex flex-wrap items-end gap-2 border-t pt-2">
          <b>فاتورة المورد ({invoicable.length} بند مسعّر):</b>
          <input className="rounded border p-2" placeholder="رقم فاتورة المورد" value={inv.no} onChange={(e) => setInv({ ...inv, no: e.target.value })} />
          <input type="date" className="rounded border p-2" value={inv.date} onChange={(e) => setInv({ ...inv, date: e.target.value })} />
          <input className="min-w-40 flex-1 rounded border p-2" placeholder="مرفقات (روابط، سطر لكل رابط)" value={inv.attachments} onChange={(e) => setInv({ ...inv, attachments: e.target.value })} />
          <input className="min-w-40 flex-1 rounded border p-2" placeholder="ملاحظات" value={inv.notes} onChange={(e) => setInv({ ...inv, notes: e.target.value })} />
          {unknownLegacy && <label className="flex items-center gap-1 text-xs font-bold text-rose-700"><input type="checkbox" checked={inv.ack} onChange={(e) => setInv({ ...inv, ack: e.target.checked })} />أؤكد مراجعة حالة الفوترة السابقة (غير معروفة)</label>}
          <span className="font-bold">الإجمالي: {totals.map(([c, v]) => `${nf(v)} ${c}`).join(' + ')}</span>
          <button type="button" disabled={busy || !oneSupplier || !inv.no.trim() || (unknownLegacy && !inv.ack)} onClick={() => void createInv()} className="rounded-lg bg-emerald-600 px-4 py-2 font-black text-white disabled:opacity-50">إنشاء الفاتورة</button>
          {!oneSupplier && <span className="text-xs font-bold text-rose-700">اختر بنوداً لمورد واحد.</span>}
          <span className="w-full text-xs text-slate-500">يُنشأ قيد مستقل لكل عملة على ذمة المورد؛ البنود غير المحددة تبقى مؤجلة. لا يُفوتر بند مرتين.</span>
        </div>}
      </div>}
    </>}

    {tab === 'invoices' && <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full min-w-[800px] text-sm"><thead className="bg-slate-50"><tr><th className="p-2 text-right">الرقم</th><th className="p-2 text-right">المورد</th><th className="p-2">فاتورة المورد</th><th className="p-2">تاريخها</th><th className="p-2">الإجمالي</th><th className="p-2">بنود</th><th className="p-2">الحالة</th><th className="p-2" /></tr></thead>
      <tbody>{invoices.map((i) => <tr key={i.id} className="border-t"><td className="p-2 font-mono font-bold">{i.invoice_no}</td><td className="p-2">{i.supplier_name}</td><td className="p-2 text-center font-mono">{i.supplier_invoice_no}</td><td className="p-2 text-center">{i.supplier_invoice_date}</td><td className="p-2 text-center font-mono font-bold">{nf(i.total)} {i.currency_code}</td><td className="p-2 text-center">{i.lines}</td><td className="p-2 text-center">{i.status === 'POSTED' ? 'مرحّلة' : <span className="text-rose-700">ملغاة</span>}</td>
        <td className="p-2">{i.status === 'POSTED' && <button type="button" disabled={busy} onClick={() => { if (window.confirm('إلغاء الفاتورة؟ يُعكس القيد وتعود بنودها «مسعّرة».')) void act(() => voidInvoice(i.id), 'أُلغيت الفاتورة'); }} className="rounded border px-2 py-1 text-xs font-bold text-rose-700">إلغاء</button>}</td></tr>)}
        {!invoices.length && <tr><td colSpan={8} className="p-6 text-center text-slate-500">لا فواتير.</td></tr>}</tbody></table></div>}
  </div>;
};
