import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  bulkLinkServices, DOMAIN_LABEL, listCatalogServices, listCategories, listUnlinkedSuppliers, saveCatalogService, saveCategory,
  type CatalogService, type MaterialDomain, type SupplierCategory, type UnlinkedSupplier,
} from '../../lib/api/externalMfgApi';
import { SuppliersServicesOverview } from './SuppliersServicesOverview';

const DomainSelect = ({ value, onChange }: { value: MaterialDomain; onChange: (v: MaterialDomain) => void }) => (
  <select aria-label="نطاق المادة" className="rounded border p-2 text-sm" value={value} onChange={(e) => onChange(e.target.value as MaterialDomain)}>
    {(Object.keys(DOMAIN_LABEL) as MaterialDomain[]).map((d) => <option key={d} value={d}>{DOMAIN_LABEL[d]}</option>)}</select>
);

/** إعدادات المصنعية: دليل الخدمات وتصنيفات الموردين (بنطاق أقمشة/خيوط)، وربط الخدمات بالموردين الحاليين. الإيقاف لا يحذف التاريخي. */
export const ExternalServicesSettings = () => {
  const [services, setServices] = useState<CatalogService[]>([]), [cats, setCats] = useState<SupplierCategory[]>([]), [unlinked, setUnlinked] = useState<UnlinkedSupplier[]>([]);
  const [svc, setSvc] = useState({ name: '', code: '', domain: 'FABRIC' as MaterialDomain }), [cat, setCat] = useState({ name: '', domain: 'FABRIC' as MaterialDomain });
  const [selSup, setSelSup] = useState<Set<string>>(new Set()), [selSvc, setSelSvc] = useState<Set<string>>(new Set());
  const [err, setErr] = useState(''), [ok, setOk] = useState('');
  const load = useCallback(async () => { try { setServices(await listCatalogServices()); setCats(await listCategories()); setUnlinked(await listUnlinkedSuppliers()); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التحميل'); } }, []);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, msg: string) => { setErr(''); setOk(''); try { await fn(); setOk(msg); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التنفيذ'); } };
  const tg = (s: Set<string>, id: string, set: (v: Set<string>) => void) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); set(n); };
  return <div className="mx-auto max-w-5xl space-y-4" dir="rtl">
    <h1 className="text-2xl font-black text-slate-900">دليل خدمات المصنعية وتصنيفات الموردين</h1>
    {err && <div role="alert" className="rounded-lg bg-rose-50 p-2 text-sm font-bold text-rose-700">{err}</div>}
    {ok && <div role="status" className="rounded-lg bg-emerald-50 p-2 text-sm font-bold text-emerald-700">{ok}</div>}

    {unlinked.length > 0 && <section className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
      <h2 className="mb-1 font-black text-amber-900">موردون حاليون بلا خدمات مصنعية ({unlinked.length})</h2>
      <p className="mb-2 text-xs text-amber-900">لا يُربط شيء تلقائياً: اختر الموردين ثم الخدمات التي تنطبق عليهم فعلاً. إرسالياتهم القديمة تبقى قابلة للاستكمال، وتخضع الجديدة للخدمات المعتمدة بعد الربط. يمكن الربط المتعدد.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div><div className="mb-1 text-sm font-bold">الموردون</div><ul className="max-h-48 space-y-1 overflow-auto">{unlinked.map((u) => <li key={u.id}><label className="flex items-center gap-2 rounded bg-white px-2 py-1 text-sm"><input type="checkbox" checked={selSup.has(u.id)} onChange={() => tg(selSup, u.id, setSelSup)} />{u.name}{u.open_jobs > 0 && <span className="text-xs text-slate-500">({u.open_jobs} إرسالية مفتوحة)</span>}<Link className="ms-auto text-xs text-indigo-700" to={`/suppliers/${u.id}/external`}>ملف المورد</Link></label></li>)}</ul></div>
        <div><div className="mb-1 text-sm font-bold">الخدمات</div><div className="flex flex-wrap gap-2">{services.filter((s) => s.is_active).map((s) => <label key={s.id} className={`flex items-center gap-1 rounded-full border bg-white px-3 py-1 text-sm ${selSvc.has(s.id) ? 'border-indigo-500 font-bold' : ''}`}><input type="checkbox" checked={selSvc.has(s.id)} onChange={() => tg(selSvc, s.id, setSelSvc)} />{s.name}</label>)}</div></div>
      </div>
      <button type="button" disabled={!selSup.size || !selSvc.size} onClick={() => void act(async () => { await bulkLinkServices([...selSup], [...selSvc]); setSelSup(new Set()); setSelSvc(new Set()); }, 'رُبطت الخدمات بالموردين المحددين')} className="mt-3 rounded-lg bg-amber-600 px-4 py-2 text-sm font-black text-white disabled:opacity-50">ربط الخدمات المحددة بالموردين المحددين</button>
    </section>}

    <div className="grid gap-4 md:grid-cols-2">
      <section className="rounded-xl border bg-white p-4">
        <h2 className="mb-2 font-black">دليل الخدمات (أنواع التجهيز)</h2>
        <div className="mb-3 flex flex-wrap gap-2"><input className="min-w-32 flex-1 rounded border p-2 text-sm" placeholder="اسم الخدمة" value={svc.name} onChange={(e) => setSvc({ ...svc, name: e.target.value })} /><input className="w-24 rounded border p-2 text-sm" placeholder="الرمز" value={svc.code} onChange={(e) => setSvc({ ...svc, code: e.target.value })} /><DomainSelect value={svc.domain} onChange={(domain) => setSvc({ ...svc, domain })} />
          <button type="button" disabled={!svc.name.trim()} onClick={() => void act(async () => { await saveCatalogService({ name: svc.name.trim(), code: svc.code.trim() || null, domain: svc.domain }); setSvc({ name: '', code: '', domain: 'FABRIC' }); }, 'أُضيفت الخدمة')} className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-black text-white disabled:opacity-50">إضافة</button></div>
        <ul className="space-y-1">{services.map((s) => <li key={s.id} className="flex items-center justify-between rounded bg-slate-50 px-2 py-1 text-sm"><span className={s.is_active ? '' : 'text-slate-400 line-through'}>{s.name}{s.code ? <span className="ms-2 font-mono text-xs text-slate-500">{s.code}</span> : null}<span className="ms-2 rounded bg-white px-1 text-[10px] font-bold text-slate-600">{DOMAIN_LABEL[s.domain]}</span></span>
          <button type="button" className="rounded border bg-white px-2 py-0.5 text-xs font-bold" onClick={() => void act(() => saveCatalogService({ id: s.id, isActive: !s.is_active }), s.is_active ? 'أُوقفت الخدمة (العمليات التاريخية باقية)' : 'فُعّلت الخدمة')}>{s.is_active ? 'إيقاف' : 'تفعيل'}</button></li>)}</ul>
        <p className="mt-2 text-xs text-slate-500">خدمات «الخيوط» لا تظهر في مصنعية الأقمشة (مخزون الأقمشة منفصل عن الخيوط).</p>
      </section>
      <section className="rounded-xl border bg-white p-4">
        <h2 className="mb-2 font-black">تصنيفات الموردين</h2>
        <div className="mb-3 flex flex-wrap gap-2"><input className="min-w-32 flex-1 rounded border p-2 text-sm" placeholder="تصنيف جديد (مثل: مصنع كوي)" value={cat.name} onChange={(e) => setCat({ ...cat, name: e.target.value })} /><DomainSelect value={cat.domain} onChange={(domain) => setCat({ ...cat, domain })} />
          <button type="button" disabled={!cat.name.trim()} onClick={() => void act(async () => { await saveCategory({ name: cat.name.trim(), domain: cat.domain }); setCat({ name: '', domain: 'FABRIC' }); }, 'أُضيف التصنيف')} className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-black text-white disabled:opacity-50">إضافة</button></div>
        <ul className="space-y-1">{cats.map((c) => <li key={c.id} className="flex items-center justify-between rounded bg-slate-50 px-2 py-1 text-sm"><span className={c.is_active ? '' : 'text-slate-400 line-through'}>{c.name}<span className="ms-2 rounded bg-white px-1 text-[10px] font-bold text-slate-600">{DOMAIN_LABEL[c.domain]}</span></span>
          <button type="button" className="rounded border bg-white px-2 py-0.5 text-xs font-bold" onClick={() => void act(() => saveCategory({ id: c.id, name: c.name, isActive: !c.is_active }), 'تم التحديث')}>{c.is_active ? 'إيقاف' : 'تفعيل'}</button></li>)}</ul>
      </section>
    </div>
    <SuppliersServicesOverview />
    <p className="text-xs text-slate-500">ربط الخدمات والتصنيفات بكل مورد من «ملف المورد ← المصنعية الخارجية». إدارة هذا الدليل بصلاحية مستقلة عن استخدام الخدمات.</p>
  </div>;
};
