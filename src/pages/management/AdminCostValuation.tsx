import { useEffect, useState } from 'react';
import * as api from '../../lib/api/managementApi';
import type { BranchValuation, StockValuation, ValAgg, ValBreakdownRow } from '../../lib/api/managementApi';
import { ErrorLine, errMsg, nf, when } from './kit';
import { SUPPORTED_CURRENCIES } from '../../lib/currency';

type Dim = 'branches' | 'warehouse' | 'item' | 'color' | 'stage' | 'status' | 'dyers' | 'stagnant';
const DIMS: Array<[Dim, string]> = [['branches', 'الفرع'], ['warehouse', 'المستودع'], ['item', 'الخامة'], ['color', 'اللون'], ['stage', 'خام / جاهز'], ['status', 'متاح / محجوز'], ['dyers', 'لدى المصابغ'], ['stagnant', 'الراكدة']];

function costCell(a: Pick<ValAgg, 'costByCurrency'>) { return a.costByCurrency.length ? a.costByCurrency.map((c) => <div key={c.currency}>{nf(c.value, 2)} {c.currency}</div>) : <span className="cx-muted">—</span>; }
function profitCell(a: ValAgg) {
  const c = a.comparable;
  if (!c.rolls) return <span className="cx-muted">غير قابل للمقارنة</span>;
  return <span style={{ color: c.profit < 0 ? 'var(--cx-bad)' : 'var(--cx-good)', fontWeight: 700 }}>{nf(c.profit, 2)} USD<div className="cx-muted text-xs" style={{ fontWeight: 400 }}>هامش {c.marginPct != null ? nf(c.marginPct, 1) : '—'}% · على التكلفة {c.markupPct != null ? nf(c.markupPct, 1) : '—'}% · {c.rolls} توب</div></span>;
}

/**
 * بطاقة قيمة المخزون بالتكلفة الإدارية (سرّية للمالك): تفصل الربح المتوقع من المخزون الحالي عن الربح الفعلي المحقق،
 * وتحلّل القيمة بالأبعاد المطلوبة دون احتساب مزدوج، وتسجّل سعر الصرف التحليلي بتاريخه.
 */
export function ValuationCard({ branchId, v, onUnpriced, onFxSaved }: { branchId: string; v: StockValuation | null; onUnpriced: () => void; onFxSaved: () => void }) {
  const [dim, setDim] = useState<Dim>('warehouse');
  const [branches, setBranches] = useState<BranchValuation[] | null>(null);
  const [err, setErr] = useState(''), [open, setOpen] = useState(false);
  const [fxIn, setFxIn] = useState<Record<string, string>>({}), [fxMsg, setFxMsg] = useState('');
  useEffect(() => { if (dim === 'branches' && !branches) api.fetchBranchesValuation().then(setBranches).catch((e) => setErr(errMsg(e))); }, [dim, branches]);
  useEffect(() => { if (v) setFxIn(Object.fromEntries(Object.entries(v.fx.used).map(([k, x]) => [k, String(x)]))); }, [v?.fx.details.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return <p className="cx-muted text-sm">جارٍ التحميل…</p>;
  const c = v.comparable, ex = v.excluded;
  const saveFx = async () => {
    setFxMsg(''); setErr('');
    try {
      const rates = Object.fromEntries(Object.entries(fxIn).filter(([, x]) => Number(x) > 0).map(([k, x]) => [k, Number(x)]));
      const r = await api.saveAnalysisFx(branchId, rates); setFxMsg(r.saved ? `تم تسجيل ${r.saved} سعر صرف تحليلي (بتاريخه ومستخدمه)` : 'لا تغيير في الأسعار'); onFxSaved();
    } catch (e) { setErr(errMsg(e)); }
  };
  const rowsFor = (): Array<{ label: string; a: ValAgg }> => {
    if (dim === 'branches') return (branches ?? []).map((b) => ({ label: `${b.branch}`, a: { ...v, ...b, rolls: b.rolls, meters: 0, kg: 0, unpricedRolls: b.rolls - b.pricedRolls, sellRolls: 0, noSellPriceRolls: 0, notConvertibleRolls: 0 } as ValAgg }));
    if (dim === 'dyers') return [{ label: 'بضاعة لدى المصابغ (AT_EXTERNAL_JOB) — منفصلة عن إجمالي المتاح/المحجوز', a: v.atDyers }];
    return (v.breakdown[dim] as ValBreakdownRow[]).map((r) => ({ label: r.label, a: r }));
  };
  const rows = rowsFor();
  const tile = 'cx-tile';
  return <div className="cx-card space-y-3 p-3">
    <div>
      <b style={{ color: 'var(--cx-brand)' }}>قيمة المخزون بالتكلفة الإدارية — الربح المتوقع (تقديري)</b>
      <p className="cx-muted mt-1 text-xs">هذا ربح <b>متوقع من بيع المخزون الحالي</b> بأسعار البيع الافتراضية وقبل المصاريف التشغيلية، وليس ربحاً محققاً. الربح الفعلي المحقق من المبيعات المعتمدة (بتكلفة مثبّتة وقت البيع) في تبويب «الربحية».</p>
    </div>
    <div className="cx-grid">
      {v.costByCurrency.map((x) => <div key={x.currency} className={`${tile} good`}><div className="l">قيمة المخزون بالتكلفة — {x.currency}</div><div className="v num">{nf(x.value, 2)}</div><div className="h num">{x.rolls} توب مُقيَّم</div></div>)}
      {!v.costByCurrency.length && <div className={`${tile} warn cx-wide`}><div className="l">قيمة المخزون بالتكلفة</div><div className="v">لا تكلفة مسجّلة بعد</div><div className="h">أدخل تكاليف الأتواب من الجدول أدناه.</div></div>}
      <div className={tile}><div className="l">قيمة البيع المتوقعة — USD</div><div className="v num">{nf(v.sellValueUsd, 2)}</div><div className="h num">{v.sellRolls} توب لها سعر بيع</div></div>
      <div className={`${tile} ${c.rolls ? (c.profit >= 0 ? 'good' : 'bad') : 'neutral'}`}><div className="l">الربح الإجمالي المتوقع — USD</div><div className="v num">{c.rolls ? nf(c.profit, 2) : '—'}</div><div className="h num">{c.rolls ? `على ${c.rolls} توب (التكلفة وسعر البيع لنفس الأتواب)` : 'لا أتواب قابلة للمقارنة'}</div></div>
      <div className={tile}><div className="l">هامش الربح المتوقع (من قيمة البيع)</div><div className="v num">{c.marginPct != null ? `${nf(c.marginPct, 1)}%` : '—'}</div><div className="h">الربح ÷ قيمة البيع</div></div>
      <div className={tile}><div className="l">نسبة الربح على التكلفة</div><div className="v num">{c.markupPct != null ? `${nf(c.markupPct, 1)}%` : '—'}</div><div className="h">الربح ÷ التكلفة (نسبة منفصلة)</div></div>
      <button type="button" className={`${tile} ${v.unpricedRolls ? 'warn' : 'good'}`} onClick={onUnpriced} style={{ textAlign: 'start' }} aria-label="عرض الأتواب غير المسعّرة"><div className="l">أتواب غير مسعّرة بالتكلفة</div><div className="v num">{v.unpricedRolls}</div><div className="h num">من {v.totalRolls} — اضغط لفتح التسعير مصفّى</div></button>
      <div className={`${tile} ${v.noSellPriceRolls ? 'warn' : 'good'}`}><div className="l">أتواب بلا سعر بيع</div><div className="v num">{v.noSellPriceRolls}</div><div className="h">من {v.totalRolls}</div></div>
      <div className={tile}><div className="l">تغطية تسعير المخزون (التكلفة)</div><div className="v num">{v.costCoveragePct != null ? `${nf(v.costCoveragePct, 1)}%` : '—'}</div><div className="h num">{v.pricedRolls} من {v.totalRolls}</div></div>
      <div className={tile}><div className="l">بيانات كافية لحساب الربح</div><div className="v num">{c.sharePct != null ? `${nf(c.sharePct, 1)}%` : '—'}</div><div className="h num">{c.rolls} توب (تكلفة + سعر بيع)</div></div>
    </div>
    {ex.rolls > 0 && <p className="rounded-lg p-2 text-xs" style={{ background: 'var(--cx-warn-bg)', color: 'var(--cx-warn)' }}>مستبعد من احتساب الربح: <b className="num">{ex.rolls}</b> توب ({nf(ex.meters, 1)} م + {nf(ex.kg, 1)} كغ) — بلا تكلفة {ex.noCost}، بلا سعر بيع {ex.noSellPrice}{ex.noFx ? `، بعملة بلا سعر صرف تحليلي ${ex.noFx}` : ''}. (قد يتداخل السببان في توب واحد.)</p>}
    {c.byCostCurrency.length > 0 && <p className="cx-muted text-xs">أساس المقارنة بالقيم الأصلية: {c.byCostCurrency.map((x) => `${nf(x.cost, 2)} ${x.currency}${x.currency !== 'USD' ? ` = ${nf(x.costUsd, 2)} USD` : ''} (${x.rolls} توب)`).join(' · ')}</p>}

    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="rounded-lg border p-2" style={{ borderColor: 'var(--cx-line)' }}>
      <summary className="cursor-pointer text-sm font-bold">سعر الصرف التحليلي (للمقارنة الإدارية فقط — لا يؤثر على المحاسبة)</summary>
      <div className="mt-2 flex flex-wrap items-end gap-3 text-sm">
        {SUPPORTED_CURRENCIES.filter((x) => x.code !== 'USD').map((x) => <label key={x.code} className="text-xs">1 دولار = ({x.code})
          <input type="number" min="0" step="0.0001" dir="ltr" value={fxIn[x.code] ?? ''} onChange={(e) => setFxIn({ ...fxIn, [x.code]: e.target.value })} className="cx-input num mt-1 block w-28" /></label>)}
        <button type="button" className="cx-btn cx-btn-primary" onClick={() => void saveFx()}>تسجيل الأسعار</button>
      </div>
      {fxMsg && <p className="mt-1 text-xs font-bold" style={{ color: 'var(--cx-good)' }}>{fxMsg}</p>}
      <p className="cx-muted mt-1 text-xs">{v.fx.source === 'none' ? 'لا سعر صرف تحليلي مسجّل: تبقى العملات منفصلة ولا يُحسب ربح غير موثوق.' : `المستخدم في هذه الأرقام: ${v.fx.details.map((d) => `${d.currency} = ${nf(d.unitsPerUsd, 4)} لكل دولار (سُجّل ${when(d.setAt)}${d.by ? ` — ${d.by}` : ''})`).join(' · ')}`}</p>
    </details>

    <div>
      <div className="cx-hscroll mb-2">{DIMS.map(([k, l]) => <button key={k} type="button" aria-pressed={dim === k} className="cx-chip" onClick={() => setDim(k)}>{l}</button>)}</div>
      <ErrorLine msg={err} />
      <div className="max-h-80 overflow-auto"><table className="cx-tbl" style={{ minWidth: '720px' }}><thead><tr><th>{DIMS.find((d) => d[0] === dim)![1]}</th><th>أتواب</th><th>بالتكلفة</th><th>قيمة البيع (USD)</th><th>الربح المتوقع</th><th>تغطية التكلفة</th><th>مستبعد من الربح</th></tr></thead><tbody>
        {rows.map((r) => <tr key={r.label}><td dir="rtl">{r.label}</td><td className="num">{r.a.rolls}</td><td className="num">{costCell(r.a)}</td><td className="num">{r.a.sellRolls || r.a.sellValueUsd ? nf(r.a.sellValueUsd, 2) : '—'}</td><td className="num">{profitCell(r.a)}</td>
          <td className="num">{r.a.costCoveragePct != null ? `${nf(r.a.costCoveragePct, 1)}%` : '—'}</td><td className="num">{r.a.excluded.rolls}</td></tr>)}
        {!rows.length && <tr><td colSpan={7} className="cx-muted p-3 text-center">{dim === 'branches' && !branches ? 'جارٍ التحميل…' : 'لا بيانات.'}</td></tr>}
      </tbody></table></div>
      {dim === 'stagnant' && <p className="cx-muted mt-1 text-xs">الراكد: توب بلا أي حركة مخزون منذ {v.stagnantDays} يوماً أو أكثر (من تاريخ آخر حركة أو إدخال).</p>}
      {dim === 'dyers' && <p className="cx-muted mt-1 text-xs">تُعرض بتكلفتها المسجّلة على الأتواب نفسها فقط ولا تُجمع مع المخزون المتاح/المحجوز، فلا تُحتسب مرتين.</p>}
    </div>
    <ul className="cx-muted list-disc pe-5 text-xs">{v.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
  </div>;
}
