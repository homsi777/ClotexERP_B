import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  addSupplierPriceApi, BASIS_LABEL, listCatalogServices, listSuppliersOverview, putSupplierServices, saveCatalogService, UNIT_LABEL,
  type BillingBasis, type CatalogService, type PricingUnit, type SupplierOverview,
} from '../../lib/api/externalMfgApi';

type Draft = { price: string; currency: string; unit: PricingUnit; basis: BillingBasis };
const EMPTY: Draft = { price: '', currency: 'USD', unit: 'METER', basis: 'RECEIVED' };

/**
 * كل المصابغ (جهات التجهيز) بخدماتها المرتبطة وسعر كل خدمة عند كل مصبغة على حدة:
 * إضافة خدمة لمصبغة، إيقافها (لا حذف: العمليات التاريخية تبقى)، وتسعيرها بالمتر أو الكيلو أو التوب أو مبلغ ثابت.
 * السعر سجل جديد بتاريخ سريان (لا يعدّل فواتير أو بنوداً سابقة). الأسعار تظهر فقط لمن يملك صلاحيتها.
 */
export const SuppliersServicesOverview = () => {
  const [rows, setRows] = useState<SupplierOverview[]>([]);
  const [catalog, setCatalog] = useState<CatalogService[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  /** خدمة جديدة بالكتابة: تُقيَّد في دليل الخدمات (أو تُستعمل إن وُجدت بالاسم) وتُربط بهذه المصبغة فقط. */
  const addTyped = async (supplierId: string) => {
    const name = (typed[supplierId] ?? '').trim();
    if (!name) return;
    let all = await listCatalogServices();
    let svc = all.find((x) => x.name.trim().toLowerCase() === name.toLowerCase());
    if (svc && svc.domain === 'YARN') throw new Error(`الخدمة «${name}» خاصة بالخيوط`);
    if (!svc) { await saveCatalogService({ name, code: null, domain: 'FABRIC' }); all = await listCatalogServices(); svc = all.find((x) => x.name.trim().toLowerCase() === name.toLowerCase()); }
    if (!svc) throw new Error('تعذّر قيد الخدمة في الدليل');
    if (!svc.is_active) await saveCatalogService({ id: svc.id, isActive: true });
    await putSupplierServices(supplierId, [{ serviceId: svc.id, isActive: true }]);
    setTyped((p) => ({ ...p, [supplierId]: '' }));
  };
  const [err, setErr] = useState(''); const [ok, setOk] = useState('');
  const load = useCallback(async () => { try { const [r, c] = await Promise.all([listSuppliersOverview(), listCatalogServices()]); setRows(r); setCatalog(c.filter((x) => x.is_active && x.domain !== 'YARN')); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التحميل'); } }, []);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, msg: string) => { setErr(''); setOk(''); try { await fn(); setOk(msg); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التنفيذ'); } };
  const dk = (sid: string, svc: string) => `${sid}|${svc}`;
  const draft = (k: string) => drafts[k] ?? EMPTY;
  const setDraft = (k: string, p: Partial<Draft>) => setDrafts((d) => ({ ...d, [k]: { ...(d[k] ?? EMPTY), ...p } }));
  return (
    <section className="rounded-xl border bg-white p-4" dir="rtl" data-testid="suppliers-services-overview">
      <h2 className="mb-1 font-black">المصابغ وخدماتها وأسعارها</h2>
      <p className="mb-3 text-xs text-slate-500">لكل مصبغة خدماتها وأسعارها الخاصة؛ قد تختلف أسعار نفس الخدمة بين مصبغتين. السعر هو قيمة تحضير/مصنعية المتر (أو الكيلو) وليس قيمة القماش. الإيقاف لا يحذف شيئاً من العمليات السابقة.</p>
      {err && <div role="alert" className="mb-2 rounded-lg bg-rose-50 p-2 text-sm font-bold text-rose-700">{err}</div>}
      {ok && <div role="status" className="mb-2 rounded-lg bg-emerald-50 p-2 text-sm font-bold text-emerald-700">{ok}</div>}
      {!rows.length && <p className="text-sm text-slate-500">لا توجد مصابغ مسجّلة كجهات تجهيز.</p>}
      <div className="space-y-2">
        {rows.map((s) => {
          const linkedIds = new Set(s.services.map((x) => x.service_id));
          const free = catalog.filter((c) => !linkedIds.has(c.id));
          return (
            <div key={s.id} className="rounded-lg border">
              <button type="button" className="flex w-full items-center justify-between p-3 text-right" onClick={() => setOpen(open === s.id ? null : s.id)}>
                <span className={`font-bold ${s.is_active ? '' : 'text-slate-400'}`}>{s.name} <span className="text-xs font-normal text-slate-500">({s.services.filter((x) => x.linked_active).length} خدمة فعّالة)</span></span>
                <span className="text-xs text-slate-500">{open === s.id ? 'إخفاء' : 'عرض / تعديل'}</span>
              </button>
              {open === s.id && (
                <div className="space-y-2 border-t p-3">
                  {!s.services.length && <p className="text-sm text-amber-700">لا خدمات مرتبطة بهذه المصبغة بعد.</p>}
                  {s.services.map((v) => {
                    const k = dk(s.id, v.service_id); const d = draft(k);
                    return (
                      <div key={v.service_id} className="rounded bg-slate-50 p-2 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className={v.linked_active ? 'font-bold' : 'text-slate-400 line-through'}>{v.name}</span>
                          <span className="text-xs text-slate-600">
                            {v.price === undefined ? 'الأسعار بصلاحية المحاسب' : v.price ? `${v.price.unit_price} ${v.price.currency_code} / ${UNIT_LABEL[v.price.pricing_unit]} — ${BASIS_LABEL[v.price.billing_basis]} (من ${v.price.effective_from})` : 'بلا سعر'}
                          </span>
                          <button type="button" className="rounded border bg-white px-2 py-0.5 text-xs font-bold"
                            onClick={() => void act(() => putSupplierServices(s.id, [{ serviceId: v.service_id, isActive: !v.linked_active }]), v.linked_active ? 'أُوقفت الخدمة لهذه المصبغة' : 'فُعّلت الخدمة')}>
                            {v.linked_active ? 'إيقاف' : 'تفعيل'}</button>
                        </div>
                        {v.linked_active && v.price !== undefined && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <input type="number" min="0" step="any" className="w-24 rounded border p-1" placeholder="السعر" value={d.price} onChange={(e) => setDraft(k, { price: e.target.value })} />
                            <input className="w-16 rounded border p-1 uppercase" value={d.currency} onChange={(e) => setDraft(k, { currency: e.target.value })} />
                            <select className="rounded border p-1" value={d.unit} onChange={(e) => setDraft(k, { unit: e.target.value as PricingUnit })}>{(Object.keys(UNIT_LABEL) as PricingUnit[]).map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}</select>
                            <select className="rounded border p-1" value={d.basis} onChange={(e) => setDraft(k, { basis: e.target.value as BillingBasis })}>{(Object.keys(BASIS_LABEL) as BillingBasis[]).map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}</select>
                            <button type="button" disabled={!(Number(d.price) >= 0) || d.price === ''} className="rounded bg-indigo-700 px-3 py-1 text-xs font-bold text-white disabled:opacity-40"
                              onClick={() => void act(async () => { await addSupplierPriceApi(s.id, { serviceId: v.service_id, unitPrice: Number(d.price), currencyCode: d.currency.trim().toUpperCase(), pricingUnit: d.unit, billingBasis: d.basis }); setDrafts((x) => ({ ...x, [k]: EMPTY })); }, 'حُفظ السعر لهذه المصبغة')}>حفظ السعر</button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <select className="rounded border p-1 text-sm" value={pick[s.id] ?? ''} onChange={(e) => setPick((p) => ({ ...p, [s.id]: e.target.value }))}>
                      <option value="">— أضف خدمة من الدليل —</option>
                      {free.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <button type="button" disabled={!pick[s.id]} className="rounded bg-emerald-700 px-3 py-1 text-xs font-bold text-white disabled:opacity-40"
                      onClick={() => void act(async () => { await putSupplierServices(s.id, [{ serviceId: pick[s.id], isActive: true }]); setPick((p) => ({ ...p, [s.id]: '' })); }, 'أُضيفت الخدمة للمصبغة')}>إضافة للمصبغة</button>
                    <input className="w-44 rounded border p-1 text-sm" placeholder="أو اكتب خدمة جديدة يدوياً" value={typed[s.id] ?? ''} onChange={(e) => setTyped((p) => ({ ...p, [s.id]: e.target.value }))} />
                    <button type="button" disabled={!(typed[s.id] ?? '').trim()} className="rounded bg-indigo-700 px-3 py-1 text-xs font-bold text-white disabled:opacity-40"
                      onClick={() => void act(() => addTyped(s.id), 'قُيّدت الخدمة في دليل الخدمات وربطت بهذه المصبغة')}>قيد وربط</button>
                    <Link className="text-xs underline" to={`/suppliers/${s.id}/external`}>ملف المورد</Link>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
