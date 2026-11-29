import { useEffect, useState } from 'react';
import * as api from '../../lib/api/managementApi';
import type { PeriodQuery, ProfitDimension, Profitability } from '../../lib/api/managementApi';
import { StockCostView } from './AdminCostStock';
import { ChartCard, CurrencyTabs, HBars } from './charts';
import { ErrorLine, errMsg, nf } from './kit';

const DIMS: Array<[ProfitDimension, string]> = [['item', 'الخامة'], ['color', 'اللون'], ['roll', 'التوب'], ['customer', 'العميل'], ['invoice', 'الفاتورة'], ['creator', 'المندوب (منشئ الفاتورة)']];
type Sub = 'profit' | 'pricing' | 'delegates';

/** القسم السري: للمالك أو لمن فوّضه صراحةً فقط (يفرضه الخادم). ربحية إدارية تقديرية وليست صافي الربح المحاسبي. */
export function AdminCostSection({ branchId, period, isOwner }: { branchId: string; period: PeriodQuery; isOwner: boolean }) {
  const [sub, setSub] = useState<Sub>('profit');
  return <div className="space-y-3">
    <p className="rounded-lg p-2 text-xs" style={{ background: 'var(--cx-warn-bg)', color: 'var(--cx-warn)' }}>قسم سرّي للمالك: ربحية إدارية تقديرية وليست صافي الربح المحاسبي. لا يؤثر على المحاسبة ولا الذمم ولا تقييم المخزون الرسمي، وتُحفظ التكلفة لحظة اعتماد البيع فلا تتغير أرباح الماضي بتغيّرها لاحقاً.</p>
    <div className="cx-hscroll">{([['profit', 'الربحية'], ['pricing', 'التسعير الإداري وقيمة المخزون'], ...(isOwner ? [['delegates', 'التفويض']] : [])] as Array<[Sub, string]>).map(([k, l]) => <button key={k} type="button" aria-pressed={sub === k} className="cx-chip" onClick={() => setSub(k)}>{l}</button>)}</div>
    {sub === 'profit' && <ProfitView branchId={branchId} period={period} />}
    {sub === 'pricing' && <StockCostView branchId={branchId} />}
    {sub === 'delegates' && isOwner && <DelegatesView branchId={branchId} />}
  </div>;
}

function ProfitView({ branchId, period }: { branchId: string; period: PeriodQuery }) {
  const [by, setBy] = useState<ProfitDimension>('item'), [p, setP] = useState<Profitability | null>(null), [err, setErr] = useState(''), [ccy, setCcy] = useState('');
  useEffect(() => { setP(null); api.fetchProfitability(branchId, period, by).then(setP).catch((e) => setErr(errMsg(e))); }, [branchId, period, by]);
  if (err) return <ErrorLine msg={err} />;
  if (!p) return <p className="cx-muted text-sm">جارٍ التحميل…</p>;
  const ccys = [...new Set([...p.byCurrency, ...p.breakdown].map((r) => r.currency))].sort();
  const cur = ccys.includes(ccy) ? ccy : ccys[0] ?? '';
  return <div className="space-y-3">
    <div className="cx-grid">{p.byCurrency.map((r) => <div key={r.currency} className={`cx-tile cx-wide ${r.profit < 0 ? 'bad' : 'good'}`}><div className="l">الربح الإداري المحقَّق من المبيعات الفعلية — {r.currency}</div><div className="v num">{nf(r.profit, 2)}{r.marginPct != null && <span className="u">(هامش {nf(r.marginPct, 1)}% من البيع)</span>}</div><div className="h num">نسبة الربح على التكلفة {r.markupPct != null ? `${nf(r.markupPct, 1)}%` : '—'} · إيراد {nf(r.revenue, 2)} − تكلفة مثبّتة وقت البيع {nf(r.cost, 2)} · {r.pricedLines} سطر</div></div>)}
      {!p.byCurrency.length && <p className="cx-muted cx-wide text-sm">لا مبيعات مُسعَّرة إدارياً في الفترة، فلا ربحية تُعرض (لا نفترض تكلفة صفرية).</p>}
      {p.belowCost.map((b) => <div key={b.currency} className={`cx-tile ${b.lines ? 'bad' : 'good'}`}><div className="l">مبيعات تحت التكلفة الإدارية — {b.currency}</div><div className="v num">{b.lines} <span className="u">سطر</span></div><div className="h num">خسارة تقديرية {nf(b.loss, 2)}</div></div>)}
      {p.unpriced.map((u) => <div key={u.currency} className="cx-tile warn"><div className="l">مبيعات بلا تكلفة إدارية (مستبعدة) — {u.currency}</div><div className="v num">{nf(u.revenue, 2)}</div><div className="h num">{u.lines} سطر · {u.sharePct != null ? `${nf(u.sharePct, 1)}% من مبيعات الفترة` : ''}</div></div>)}</div>
    {(p.returns.counted.length > 0 || p.returns.excluded > 0 || p.currencyMismatch > 0) && <p className="cx-muted text-xs">
      {p.returns.counted.length > 0 && <>مرتجعات محسومة: {p.returns.counted.map((r) => `${nf(r.revenue, 2)} ${r.currency} (تكلفتها ${nf(r.cost, 2)})`).join(' · ')}. </>}
      {p.returns.excluded > 0 && <>{p.returns.excluded} سطر مرتجع بلا لقطة تكلفة مطابقة — مستبعد. </>}
      {p.currencyMismatch > 0 && <>{p.currencyMismatch} سطراً بعملة تكلفة تخالف عملة البيع — مستبعد (لا تحويل بين العملات).</>}</p>}
    <div className="cx-hscroll">{DIMS.map(([k, l]) => <button key={k} type="button" aria-pressed={by === k} className="cx-chip" onClick={() => setBy(k)}>حسب {l}</button>)}</div>
    <ChartCard title={`الربحية حسب ${DIMS.find((d) => d[0] === by)![1]}`} right={<CurrencyTabs currencies={ccys} value={cur} onChange={setCcy} />} empty={!ccys.length ? 'لا بيانات مُسعَّرة.' : undefined}>
      <HBars unit={cur} legend={['الربح']} items={p.breakdown.filter((r) => r.currency === cur).slice(0, 12).map((r) => ({ label: `${r.label}${r.marginPct != null ? ` (${nf(r.marginPct, 0)}%)` : ''}`, values: [r.profit] }))} />
      <div className="mt-3 overflow-x-auto"><table className="cx-tbl"><thead><tr><th>{DIMS.find((d) => d[0] === by)![1]}</th><th>إيراد</th><th>تكلفة</th><th>ربح</th><th>هامش (من البيع)</th><th>نسبة على التكلفة</th></tr></thead><tbody>
        {p.breakdown.filter((r) => r.currency === cur).map((r) => <tr key={r.label} className="num"><td dir="rtl">{r.label}</td><td>{nf(r.revenue, 2)}</td><td>{nf(r.cost, 2)}</td><td style={{ color: r.profit < 0 ? 'var(--cx-bad)' : undefined, fontWeight: 700 }}>{nf(r.profit, 2)}</td><td>{r.marginPct != null ? `${nf(r.marginPct, 1)}%` : '—'}</td><td>{r.markupPct != null ? `${nf(r.markupPct, 1)}%` : '—'}</td></tr>)}</tbody></table></div>
    </ChartCard>
    <ul className="cx-muted list-disc pe-5 text-xs">{p.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
  </div>;
}

function DelegatesView({ branchId }: { branchId: string }) {
  const [users, setUsers] = useState<Array<{ id: string; name: string }>>([]), [sel, setSel] = useState<Set<string>>(new Set()), [err, setErr] = useState(''), [ok, setOk] = useState('');
  useEffect(() => { void Promise.all([api.fetchBranchUsers(branchId), api.fetchDelegates(branchId)]).then(([u, d]) => { setUsers(u); setSel(new Set(d.map((x) => x.user_id))); }).catch((e) => setErr(errMsg(e))); }, [branchId]);
  const save = async () => { try { await api.saveDelegates(branchId, [...sel]); setOk('تم حفظ التفويض'); } catch (e) { setErr(errMsg(e)); } };
  return <div className="space-y-2">
    <p className="rounded-lg p-2 text-xs" style={{ background: 'var(--cx-bad-bg)', color: 'var(--cx-bad)' }}>لا يحصل أي مستخدم (مدير فرع/مدير نظام/محاسب/مدير مبيعات) على التكلفة أو الربحية تلقائياً. التفويض صريح، لفرع واحد، ولا يمنح لوحة المالك. اتركه فارغاً ما لم توافق بنفسك.</p>
    <ErrorLine msg={err} />{ok && <p className="text-sm font-bold" style={{ color: 'var(--cx-good)' }}>{ok}</p>}
    <div className="cx-card p-2">{users.map((u) => <label key={u.id} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" checked={sel.has(u.id)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(u.id)) n.delete(u.id); else n.add(u.id); return n; })} />{u.name}</label>)}</div>
    <button type="button" className="cx-btn cx-btn-primary" onClick={() => void save()}>حفظ التفويض</button>
  </div>;
}
