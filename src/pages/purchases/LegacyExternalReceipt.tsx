import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { createLegacyReceiptApi, getExternalSettings, listSupplierServicesApi, setExternalSettings, type SupplierServiceLink } from '../../lib/api/externalMfgApi';
import { listSuppliers, type ApiSupplier } from '../../lib/api/suppliersApi';
import { listWarehouses, type ApiWarehouse } from '../../lib/api/warehousesApi';
import { listFabricItems, type ApiFabricItem } from '../../lib/api/fabricItemsApi';
import { usePermissions } from '../../hooks/usePermissions';

interface Row { itemId: string; lengthM: string; weightKg: string; barcode: string; colorName: string; colorCode: string; widthCm: string; gsm: string; defective: boolean; defectReason: 'DYE_HOUSE' | 'INTERNAL_KNITTING' | 'OTHER'; responsible: string; notes: string; serviceIds: string[] | null }
const blank = (): Row => ({ itemId: '', lengthM: '', weightKg: '', barcode: '', colorName: '', colorCode: '', widthCm: '', gsm: '', defective: false, defectReason: 'DYE_HOUSE', responsible: '', notes: '', serviceIds: null });
const BILLING: Array<[string, string]> = [['UNKNOWN', 'غير معروفة (الافتراضي: تُراجع قبل الفوترة)'], ['UNBILLED', 'غير مفوترة'], ['PARTIAL', 'مفوترة جزئياً'], ['FULL', 'مفوترة بالكامل (تُستبعد من الفوترة)']];

/** استلام مصنعية من البرنامج القديم: بلا إرسالية سابقة ولا حركة خروج ولا خصم من المخزون الحالي. */
export const LegacyExternalReceipt = () => {
  const { user } = usePermissions();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [suppliers, setSuppliers] = useState<ApiSupplier[]>([]), [whs, setWhs] = useState<ApiWarehouse[]>([]), [items, setItems] = useState<ApiFabricItem[]>([]);
  const [supplierId, setSupplierId] = useState(''), [svcs, setSvcs] = useState<SupplierServiceLink[]>([]), [svcSel, setSvcSel] = useState<string[]>([]);
  const [f, setF] = useState({ legacyNo: '', receiptNo: '', notes: '', attachments: '', wh: '', billing: 'UNKNOWN', billingNote: '' });
  const [rows, setRows] = useState<Row[]>([blank()]), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ jobNo: string; supplierId: string } | null>(null);
  const isAdmin = (user as { role?: string } | null)?.role === 'admin';
  useEffect(() => {
    void getExternalSettings().then((s) => setEnabled(s.legacyReceiptEnabled)).catch(() => setEnabled(false));
    void listSuppliers({ isProcessingParty: true } as never).then((r) => setSuppliers((r as unknown as { data: ApiSupplier[] }).data)).catch(() => setSuppliers([]));
    void listWarehouses({ status: 'active' }).then(setWhs).catch(() => setWhs([]));
    void listFabricItems({ pageSize: 300 } as never).then((r) => setItems(r.data)).catch(() => setItems([]));
  }, []);
  useEffect(() => { setSvcSel([]); setSvcs([]); if (supplierId) void listSupplierServicesApi(supplierId, true).then((r) => setSvcs(r.filter((x) => x.domain !== 'YARN'))).catch(() => setSvcs([])); }, [supplierId]);
  const patch = (i: number, p: Partial<Row>) => setRows((a) => a.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const valid = supplierId && svcSel.length && f.receiptNo.trim() && f.wh && rows.every((r) => r.itemId && Number(r.lengthM) > 0 && (!r.defective || r.responsible.trim()));
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const num = (v: string) => (v.trim() === '' ? null : Number(v));
      const r = await createLegacyReceiptApi({
        requestId: crypto.randomUUID(), supplierId, serviceIds: svcSel, legacyDispatchNo: f.legacyNo.trim() || null, supplierReceiptNo: f.receiptNo.trim(), notes: f.notes.trim() || undefined,
        attachments: f.attachments.split('\n').map((x) => x.trim()).filter(Boolean), billingStatus: f.billing, billingNote: f.billingNote.trim() || null, destinationWarehouseId: f.wh,
        lines: rows.map((x) => ({ itemId: x.itemId, lengthM: Number(x.lengthM), weightKg: num(x.weightKg), barcode: x.barcode.trim() || undefined, colorName: x.colorName.trim() || undefined, colorCode: x.colorCode.trim() || undefined, widthCm: num(x.widthCm), gsm: num(x.gsm),
          defective: x.defective, defectReason: x.defective ? x.defectReason : undefined, responsibleParty: x.defective ? x.responsible.trim() : undefined, notes: x.notes.trim() || undefined, serviceIds: x.serviceIds ?? undefined })),
      });
      setDone({ jobNo: r.data.jobNo, supplierId }); setBusy(false);
    } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر الحفظ'); setBusy(false); }
  };
  if (done) return <div className="mx-auto max-w-xl space-y-3 rounded-xl border border-emerald-300 bg-emerald-50 p-6 text-center" dir="rtl"><div className="text-lg font-black text-emerald-800">تم الاستلام — المرجع الداخلي <span className="font-mono">{done.jobNo}</span></div><p className="text-sm text-emerald-900">دخلت الأتواب المخزون دون حركة خروج أو خصم. تظهر الخدمات للمحاسب في «مصنعيات بانتظار التسعير».</p><div className="flex justify-center gap-2 text-sm font-bold"><button type="button" className="rounded-lg bg-indigo-600 px-4 py-2 text-white" onClick={() => window.location.reload()}>استلام آخر</button><Link className="rounded-lg border bg-white px-4 py-2" to={`/suppliers/${done.supplierId}/external`}>ملف المورد</Link></div></div>;
  if (enabled === null) return <div className="p-8 text-center text-slate-500" dir="rtl">جارٍ التحميل…</div>;
  return <div className="mx-auto max-w-6xl space-y-4" dir="rtl">
    <h1 className="text-2xl font-black text-slate-900">استلام مصنعية من البرنامج القديم</h1>
    <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">للبضائع المرحّلة من البرنامج القديم دون إرسالية سابقة بهذا النظام: لا حركة خروج، ولا خصم من المخزون الحالي، ولا خيسان أو متبقٍّ لدى المورد (لا بيانات إرسال). يُنشأ مرجع داخلي تلقائياً، وتظهر الخدمات للمحاسب للتسعير.</p>
    {isAdmin && <label className="flex items-center gap-2 rounded-xl border bg-white p-3 text-sm font-bold"><input type="checkbox" checked={enabled} onChange={(e) => void setExternalSettings(e.target.checked).then(() => setEnabled(e.target.checked))} /> تفعيل هذا المسار لهذا الفرع (مرحلة الانتقال) — أوقفه عند انتهاء الترحيل</label>}
    {!enabled ? <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center font-bold text-rose-800">هذا المسار غير مفعّل لهذا الفرع. اطلب من المدير تفعيله.</div> : <>
      <section className="grid gap-3 rounded-xl border bg-white p-4 md:grid-cols-3">
        <label className="text-sm font-bold">المورد<select className="mt-1 block w-full rounded border p-2" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">— اختر —</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="text-sm font-bold">رقم ورقة الاستلام من المورد *<input className="mt-1 block w-full rounded border p-2" value={f.receiptNo} onChange={(e) => setF({ ...f, receiptNo: e.target.value })} /></label>
        <label className="text-sm font-bold">رقم ورقة الإرسال القديمة (اختياري)<input className="mt-1 block w-full rounded border p-2" value={f.legacyNo} onChange={(e) => setF({ ...f, legacyNo: e.target.value })} /></label>
        <div className="md:col-span-3"><div className="mb-1 text-sm font-bold">الخدمات المنفذة (من خدمات المورد) *</div>
          {supplierId && !svcs.length ? <p className="text-sm text-rose-700">لا خدمات مرتبطة بهذا المورد. اربطها من <Link className="underline" to={`/suppliers/${supplierId}/external`}>ملف المورد</Link>.</p> :
            <div className="flex flex-wrap gap-2">{svcs.map((s) => <label key={s.service_id} className={`flex items-center gap-1 rounded-full border px-3 py-1 text-sm ${svcSel.includes(s.service_id) ? 'border-indigo-500 bg-indigo-50 font-bold' : ''}`}><input type="checkbox" checked={svcSel.includes(s.service_id)} onChange={(e) => setSvcSel((a) => (e.target.checked ? [...a, s.service_id] : a.filter((x) => x !== s.service_id)))} />{s.name}</label>)}</div>}</div>
        <label className="text-sm font-bold">مستودع الاستلام *<select className="mt-1 block w-full rounded border p-2" value={f.wh} onChange={(e) => setF({ ...f, wh: e.target.value })}><option value="">— اختر —</option>{whs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <label className="text-sm font-bold">حالة الفوترة السابقة<select className="mt-1 block w-full rounded border p-2" value={f.billing} onChange={(e) => setF({ ...f, billing: e.target.value })}>{BILLING.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <input className="self-end rounded border p-2 text-sm" placeholder="ملاحظة الفوترة السابقة" value={f.billingNote} onChange={(e) => setF({ ...f, billingNote: e.target.value })} />
        <textarea className="rounded border p-2 text-sm md:col-span-2" placeholder="ملاحظات" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <textarea className="rounded border p-2 text-sm" placeholder="مرفقات (رابط في كل سطر)" value={f.attachments} onChange={(e) => setF({ ...f, attachments: e.target.value })} />
      </section>
      <section className="rounded-xl border bg-white p-4">
        <h2 className="mb-2 font-black">الأتواب المستلمة (الأمتار والأوزان والألوان والجودة)</h2>
        <div className="space-y-2">{rows.map((r, i) => <div key={i} className="rounded-lg border bg-slate-50 p-2">
          <div className="grid gap-2 md:grid-cols-6">
            <select className="rounded border p-2 text-sm md:col-span-2" aria-label="الخامة" value={r.itemId} onChange={(e) => patch(i, { itemId: e.target.value })}><option value="">— الخامة —</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select>
            <input className="rounded border p-2 text-sm" type="number" min="0" step="0.001" aria-label="الأمتار" placeholder="الأمتار *" value={r.lengthM} onChange={(e) => patch(i, { lengthM: e.target.value })} />
            <input className="rounded border p-2 text-sm" type="number" min="0" step="0.001" aria-label="الوزن" placeholder="الوزن كغ" value={r.weightKg} onChange={(e) => patch(i, { weightKg: e.target.value })} />
            <input className="rounded border p-2 text-sm" placeholder="باركود (تلقائي إن تُرك)" value={r.barcode} onChange={(e) => patch(i, { barcode: e.target.value })} />
            <button type="button" className="rounded border bg-white p-2 text-xs font-bold text-rose-700" onClick={() => setRows((a) => (a.length > 1 ? a.filter((_, j) => j !== i) : [blank()]))}>حذف</button>
            <input className="rounded border p-2 text-sm" placeholder="اللون" value={r.colorName} onChange={(e) => patch(i, { colorName: e.target.value })} />
            <input className="rounded border p-2 text-sm" placeholder="كود اللون" value={r.colorCode} onChange={(e) => patch(i, { colorCode: e.target.value })} />
            <input className="rounded border p-2 text-sm" type="number" placeholder="العرض سم" value={r.widthCm} onChange={(e) => patch(i, { widthCm: e.target.value })} />
            <input className="rounded border p-2 text-sm" type="number" placeholder="gsm" value={r.gsm} onChange={(e) => patch(i, { gsm: e.target.value })} />
            <input className="rounded border p-2 text-sm md:col-span-2" placeholder="ملاحظات" value={r.notes} onChange={(e) => patch(i, { notes: e.target.value })} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1 font-bold"><input type="checkbox" checked={r.defective} onChange={(e) => patch(i, { defective: e.target.checked })} /> معيب (يُحجز للفحص)</label>
            {r.defective && <><select className="rounded border p-1" value={r.defectReason} onChange={(e) => patch(i, { defectReason: e.target.value as Row['defectReason'] })}><option value="DYE_HOUSE">المصبغة</option><option value="INTERNAL_KNITTING">حياكة داخلية</option><option value="OTHER">أخرى</option></select><input className="rounded border p-1" placeholder="الجهة المسؤولة *" value={r.responsible} onChange={(e) => patch(i, { responsible: e.target.value })} /></>}
            {svcSel.length > 1 && <span className="flex items-center gap-2"><b>الخدمات المنفذة على هذا التوب:</b>{svcs.filter((s) => svcSel.includes(s.service_id)).map((s) => <label key={s.service_id} className="flex items-center gap-1"><input type="checkbox" checked={(r.serviceIds ?? svcSel).includes(s.service_id)} onChange={(e) => { const base = r.serviceIds ?? svcSel; patch(i, { serviceIds: e.target.checked ? [...new Set([...base, s.service_id])] : base.filter((x) => x !== s.service_id) }); }} />{s.name}</label>)}</span>}
          </div>
        </div>)}</div>
        <button type="button" className="mt-2 text-sm font-bold text-indigo-700" onClick={() => setRows((a) => [...a, blank()])}>+ إضافة توب</button>
      </section>
      {err && <div role="alert" className="rounded-lg bg-rose-50 p-2 text-sm font-bold text-rose-700">{err}</div>}
      <button type="button" disabled={!valid || busy} onClick={() => void save()} className="rounded-lg bg-indigo-600 px-6 py-3 font-black text-white disabled:opacity-50">{busy ? 'جارٍ الحفظ…' : 'حفظ الاستلام وإنشاء المرجع الداخلي'}</button>
    </>}
  </div>;
};
