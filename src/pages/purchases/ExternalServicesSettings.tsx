import { useCallback, useEffect, useState } from 'react';
import { listCatalogServices, listCategories, saveCatalogService, saveCategory, type CatalogService, type SupplierCategory } from '../../lib/api/externalMfgApi';

/** إعدادات المصنعية: دليل الخدمات (أنواع التجهيز) وتصنيفات الموردين. الإيقاف لا يحذف العمليات التاريخية. */
export const ExternalServicesSettings = () => {
  const [services, setServices] = useState<CatalogService[]>([]), [cats, setCats] = useState<SupplierCategory[]>([]);
  const [svc, setSvc] = useState({ name: '', code: '', description: '' }), [cat, setCat] = useState('');
  const [err, setErr] = useState(''), [ok, setOk] = useState('');
  const load = useCallback(async () => { try { setServices(await listCatalogServices()); setCats(await listCategories()); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التحميل'); } }, []);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, msg: string) => { setErr(''); setOk(''); try { await fn(); setOk(msg); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التنفيذ'); } };
  return <div className="mx-auto max-w-5xl space-y-4" dir="rtl">
    <h1 className="text-2xl font-black text-slate-900">دليل خدمات المصنعية وتصنيفات الموردين</h1>
    {err && <div role="alert" className="rounded-lg bg-rose-50 p-2 text-sm font-bold text-rose-700">{err}</div>}
    {ok && <div role="status" className="rounded-lg bg-emerald-50 p-2 text-sm font-bold text-emerald-700">{ok}</div>}
    <div className="grid gap-4 md:grid-cols-2">
      <section className="rounded-xl border bg-white p-4">
        <h2 className="mb-2 font-black">دليل الخدمات (أنواع التجهيز)</h2>
        <div className="mb-3 flex flex-wrap gap-2"><input className="min-w-32 flex-1 rounded border p-2 text-sm" placeholder="اسم الخدمة" value={svc.name} onChange={(e) => setSvc({ ...svc, name: e.target.value })} /><input className="w-24 rounded border p-2 text-sm" placeholder="الرمز" value={svc.code} onChange={(e) => setSvc({ ...svc, code: e.target.value })} />
          <button type="button" disabled={!svc.name.trim()} onClick={() => void act(async () => { await saveCatalogService({ name: svc.name.trim(), code: svc.code.trim() || null, description: svc.description || null }); setSvc({ name: '', code: '', description: '' }); }, 'أُضيفت الخدمة')} className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-black text-white disabled:opacity-50">إضافة</button></div>
        <ul className="space-y-1">{services.map((s) => <li key={s.id} className="flex items-center justify-between rounded bg-slate-50 px-2 py-1 text-sm"><span className={s.is_active ? '' : 'text-slate-400 line-through'}>{s.name}{s.code ? <span className="ms-2 font-mono text-xs text-slate-500">{s.code}</span> : null}</span>
          <button type="button" className="rounded border bg-white px-2 py-0.5 text-xs font-bold" onClick={() => void act(() => saveCatalogService({ id: s.id, isActive: !s.is_active }), s.is_active ? 'أُوقفت الخدمة (العمليات التاريخية باقية)' : 'فُعّلت الخدمة')}>{s.is_active ? 'إيقاف' : 'تفعيل'}</button></li>)}</ul>
      </section>
      <section className="rounded-xl border bg-white p-4">
        <h2 className="mb-2 font-black">تصنيفات الموردين</h2>
        <div className="mb-3 flex gap-2"><input className="flex-1 rounded border p-2 text-sm" placeholder="تصنيف جديد (مثل: مصنع كوي)" value={cat} onChange={(e) => setCat(e.target.value)} />
          <button type="button" disabled={!cat.trim()} onClick={() => void act(async () => { await saveCategory({ name: cat.trim() }); setCat(''); }, 'أُضيف التصنيف')} className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-black text-white disabled:opacity-50">إضافة</button></div>
        <ul className="space-y-1">{cats.map((c) => <li key={c.id} className="flex items-center justify-between rounded bg-slate-50 px-2 py-1 text-sm"><span className={c.is_active ? '' : 'text-slate-400 line-through'}>{c.name}</span>
          <button type="button" className="rounded border bg-white px-2 py-0.5 text-xs font-bold" onClick={() => void act(() => saveCategory({ id: c.id, name: c.name, isActive: !c.is_active }), 'تم التحديث')}>{c.is_active ? 'إيقاف' : 'تفعيل'}</button></li>)}</ul>
      </section>
    </div>
    <p className="text-xs text-slate-500">ربط الخدمات والتصنيفات بكل مورد من «ملف المورد ← المصنعية الخارجية».</p>
  </div>;
};
