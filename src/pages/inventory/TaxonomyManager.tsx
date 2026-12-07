import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronLeft, Loader2, RotateCcw } from 'lucide-react';
import {
  taxonomyApi, type CorrectionPlan, type Finding, type Operation, type RollRow, type TreeRow,
} from '../../lib/api/taxonomyApi';

type Tab = 'tree' | 'audit' | 'correction' | 'log';
type Action =
  | { kind: 'edit-item'; itemId: string; name: string; code: string }
  | { kind: 'edit-color'; colorId: string; nameAr: string; code: string }
  | { kind: 'merge-item'; itemId: string; name: string }
  | { kind: 'merge-color'; colorId: string; itemId: string; name: string }
  | { kind: 'move-rolls'; itemId: string; colorId: string | null }
  | { kind: 'deactivate'; entity: 'item' | 'color'; id: string; name: string };

const KIND_LABEL: Record<string, string> = {
  ITEM_SAME_NAME_CODE: 'خامتان متطابقتان (اسم+كود)', ITEM_SAME_NAME_DIFF_CODE: 'نفس الاسم بكود مختلف', ITEM_PREFIX_CODE: 'كودان متداخلان',
  ITEM_FORMAT_ONLY_CODE: 'اختلاف تنسيق الكود فقط', ITEM_SIMILAR_NAME: 'أسماء متقاربة', COLOR_MULTI_CODES: 'لون بعدة أكواد',
  CODE_MULTI_COLORS: 'كود لعدة ألوان', UNUSED_ITEM: 'خامة بلا أتواب', UNUSED_COLOR: 'لون بلا أتواب',
};
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const itemCode = (r: TreeRow) => r.supplier_code || r.internal_code; // الكود التجاري يُعرض دائماً

export default function TaxonomyManager() {
  const [tab, setTab] = useState<Tab>('tree');
  const [tree, setTree] = useState<TreeRow[]>([]);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [ops, setOps] = useState<Operation[]>([]);
  const [plan, setPlan] = useState<CorrectionPlan | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [rolls, setRolls] = useState<RollRow[] | null>(null);
  const [rollSel, setRollSel] = useState<Set<string>>(new Set());
  const [targetItem, setTargetItem] = useState('');
  const [targetColor, setTargetColor] = useState('');
  const [f1, setF1] = useState(''); const [f2, setF2] = useState(''); const [reason, setReason] = useState('');
  const [preview, setPreview] = useState('');

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ ok: false, text: (e as Error).message || 'فشلت العملية' }); } finally { setBusy(false); }
  };
  const loadTree = useCallback(() => guard(async () => setTree(await taxonomyApi.tree())), []);
  useEffect(() => { void loadTree(); }, [loadTree]);
  useEffect(() => {
    if (tab === 'log') void guard(async () => setOps(await taxonomyApi.operations()));
    if (tab === 'audit') void guard(async () => setFindings((await taxonomyApi.audit()).findings));
  }, [tab]);

  const items = useMemo(() => {
    const m = new Map<string, { row: TreeRow; colors: TreeRow[]; rolls: number; meters: number; kg: number }>();
    for (const r of tree) {
      const g = m.get(r.item_id) ?? { row: r, colors: [], rolls: 0, meters: 0, kg: 0 };
      if (r.color_id) g.colors.push(r);
      g.rolls += r.rolls; g.meters += r.meters; g.kg += r.kg;
      m.set(r.item_id, g);
    }
    const q = search.trim().toLowerCase();
    return [...m.values()].filter((g) => !q || `${g.row.item_name} ${itemCode(g.row)}`.toLowerCase().includes(q)
      || g.colors.some((c) => `${c.name_ar ?? ''} ${c.color_code ?? ''}`.toLowerCase().includes(q)));
  }, [tree, search]);

  const itemName = (id: string) => tree.find((r) => r.item_id === id)?.item_name ?? id.slice(0, 8);
  const allItems = useMemo(() => [...new Map(tree.map((r) => [r.item_id, r])).values()], [tree]);
  const colorsOfTarget = useMemo(() => tree.filter((r) => r.item_id === targetItem && r.color_id), [tree, targetItem]);

  const startAction = (a: Action) => {
    setAction(a); setReason(''); setPreview(''); setTargetItem(''); setTargetColor(''); setRolls(null); setRollSel(new Set());
    if (a.kind === 'edit-item') { setF1(a.name); setF2(a.code); }
    if (a.kind === 'edit-color') { setF1(a.nameAr); setF2(a.code); }
    if (a.kind === 'move-rolls') void guard(async () => setRolls(await taxonomyApi.rolls(a.itemId, a.colorId)));
  };

  const run = () => guard(async () => {
    if (!action) return;
    if (reason.trim().length < 3) throw new Error('اكتب سبب العملية');
    if (action.kind === 'edit-item') await taxonomyApi.edit('item', action.itemId, { name: f1.trim(), supplier_code: f2.trim() || null }, reason);
    else if (action.kind === 'edit-color') await taxonomyApi.edit('color', action.colorId, { name_ar: f1.trim(), color_code: f2.trim() || null }, reason);
    else if (action.kind === 'deactivate') await taxonomyApi.edit(action.entity, action.id, { is_active: false }, reason);
    else if (action.kind === 'merge-item') {
      if (!targetItem) throw new Error('اختر الخامة الهدف');
      const r = await taxonomyApi.merge('item', action.itemId, targetItem, reason);
      setMsg({ ok: true, text: `تم الدمج: ${r.summary.movedRolls} توب${r.summary.deactivatedSource ? ' — وعُطّلت الخامة المصدر' : ''}` });
    } else if (action.kind === 'merge-color') {
      if (!targetColor) throw new Error('اختر اللون الهدف');
      const r = await taxonomyApi.merge('color', action.colorId, targetColor, reason, action.itemId);
      setMsg({ ok: true, text: `تم الدمج: ${r.summary.movedRolls} توب` });
    } else if (action.kind === 'move-rolls') {
      if (!targetItem || rollSel.size === 0) throw new Error('اختر الأتواب والخامة الهدف');
      await taxonomyApi.relink([...rollSel], targetItem, targetColor || null, reason);
      setMsg({ ok: true, text: `تم نقل ${rollSel.size} توب (لم تتغير الكميات ولا الباركود)` });
    }
    setAction(null);
    await loadTree();
  });

  const doPreview = () => guard(async () => {
    if (action?.kind !== 'move-rolls' || !targetItem || rollSel.size === 0) return;
    const p = await taxonomyApi.previewRelink([...rollSel], targetItem, targetColor || null);
    setPreview(`سيُنقل ${p.rolls} توب — ${fmt(p.meters)} م — ${fmt(p.kg)} كغ (${p.alreadyCorrect} مرتبط مسبقاً)`);
  });

  const Btn = (p: { onClick: () => void; children: React.ReactNode; danger?: boolean }) => (
    <button type="button" onClick={p.onClick} disabled={busy}
      className={`rounded border px-2 py-0.5 text-xs ${p.danger ? 'border-red-300 text-red-700' : 'border-slate-300 text-slate-700'} hover:bg-slate-50 disabled:opacity-50`}>{p.children}</button>
  );

  return (
    <div className="space-y-4 p-4" dir="rtl">
      <h1 className="text-xl font-bold">إدارة تصنيفات الخامات</h1>
      <p className="text-sm text-slate-600">الهرمية: اسم الخامة ← كود الخامة ← اسم اللون ← كود اللون. كل العمليات تعيد الربط فقط (لا تغيّر الباركود ولا الكميات ولا التكلفة) وتُسجَّل وقابلة للتراجع.</p>
      <div className="flex gap-2 border-b">
        {([['tree', 'الشجرة'], ['audit', 'تدقيق التصنيفات'], ['correction', 'تصحيح من تدقيق الاستيراد'], ['log', 'سجل العمليات']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`px-3 py-2 text-sm ${tab === k ? 'border-b-2 border-blue-600 font-semibold' : 'text-slate-500'}`}>{l}</button>
        ))}
        {busy && <Loader2 className="mt-2 h-4 w-4 animate-spin" />}
      </div>
      {msg && <div className={`rounded p-2 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{msg.text}</div>}

      {action && (
        <div className="space-y-2 rounded border bg-slate-50 p-3 text-sm">
          <div className="font-semibold">{{ 'edit-item': 'تعديل خامة', 'edit-color': 'تعديل لون', 'merge-item': `دمج الخامة «${(action as { name?: string }).name}» في خامة أخرى`, 'merge-color': `دمج اللون «${(action as { name?: string }).name}» في لون آخر`, 'move-rolls': 'نقل أتواب مختارة', deactivate: `تعطيل «${(action as { name?: string }).name}» (غير مستخدم)` }[action.kind]}</div>
          {(action.kind === 'edit-item' || action.kind === 'edit-color') && (
            <div className="flex gap-2">
              <input className="rounded border px-2 py-1" value={f1} onChange={(e) => setF1(e.target.value)} placeholder="الاسم" />
              <input className="rounded border px-2 py-1" value={f2} onChange={(e) => setF2(e.target.value)} placeholder="الكود التجاري" />
            </div>
          )}
          {(action.kind === 'merge-item' || action.kind === 'move-rolls') && (
            <select className="rounded border px-2 py-1" value={targetItem} onChange={(e) => { setTargetItem(e.target.value); setTargetColor(''); }}>
              <option value="">— الخامة الهدف —</option>
              {allItems.filter((r) => action.kind === 'move-rolls' || r.item_id !== (action as { itemId: string }).itemId).map((r) => <option key={r.item_id} value={r.item_id}>{r.item_name} / {itemCode(r)}</option>)}
            </select>
          )}
          {action.kind === 'merge-item' && <div className="text-amber-700">إن اختلف الكود التجاري بين الخامتين (مثل 1300 و 261300) تحقق جيداً: لا يتم أي دمج تلقائي.</div>}
          {action.kind === 'move-rolls' && targetItem && (
            <select className="mr-2 rounded border px-2 py-1" value={targetColor} onChange={(e) => setTargetColor(e.target.value)}>
              <option value="">— إبقاء لون كل توب —</option>
              {[...new Map(colorsOfTarget.map((c) => [c.color_id, c])).values()].map((c) => <option key={c.color_id!} value={c.color_id!}>{c.name_ar} / {c.color_code}</option>)}
            </select>
          )}
          {action.kind === 'merge-color' && (
            <select className="rounded border px-2 py-1" value={targetColor} onChange={(e) => setTargetColor(e.target.value)}>
              <option value="">— اللون الهدف —</option>
              {tree.filter((c) => c.item_id === action.itemId && c.color_id && c.color_id !== action.colorId).map((c) => <option key={c.color_id!} value={c.color_id!}>{c.name_ar} / {c.color_code}</option>)}
            </select>
          )}
          {action.kind === 'move-rolls' && rolls && (
            <div className="max-h-48 overflow-auto rounded border bg-white">
              <label className="block border-b px-2 py-1"><input type="checkbox" checked={rollSel.size === rolls.length} onChange={(e) => setRollSel(e.target.checked ? new Set(rolls.map((r) => r.id)) : new Set())} /> الكل ({rolls.length})</label>
              {rolls.map((r) => (
                <label key={r.id} className="flex gap-3 px-2 py-0.5"><input type="checkbox" checked={rollSel.has(r.id)} onChange={(e) => { const n = new Set(rollSel); if (e.target.checked) n.add(r.id); else n.delete(r.id); setRollSel(n); }} />
                  <span className="w-40">{r.barcode}</span><span>{fmt(Number(r.length_m))} م</span><span>{r.status}</span><span>{r.lot_no}</span></label>
              ))}
            </div>
          )}
          {preview && <div className="rounded bg-blue-50 p-2 text-blue-900">{preview}</div>}
          <input className="w-full rounded border px-2 py-1" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب العملية (إلزامي)" />
          <div className="flex gap-2">
            {action.kind === 'move-rolls' && <Btn onClick={() => void doPreview()}>معاينة</Btn>}
            <Btn onClick={() => void run()}>تنفيذ</Btn><Btn onClick={() => setAction(null)}>إلغاء</Btn>
          </div>
        </div>
      )}

      {tab === 'tree' && (
        <div className="space-y-2">
          <input className="w-72 rounded border px-2 py-1 text-sm" placeholder="بحث بالاسم أو الكود" value={search} onChange={(e) => setSearch(e.target.value)} />
          <table className="w-full text-sm">
            <thead><tr className="border-b text-right text-slate-500"><th>الخامة / اللون</th><th>الكود التجاري</th><th>أتواب</th><th>متر</th><th>كغ</th><th>إجراءات</th></tr></thead>
            <tbody>
              {items.map((g) => {
                const isOpen = open.has(g.row.item_id);
                return (
                  <>
                    <tr key={g.row.item_id} className={`border-b bg-slate-50 font-medium ${g.row.item_active ? '' : 'opacity-50'}`}>
                      <td><button type="button" onClick={() => { const n = new Set(open); if (isOpen) n.delete(g.row.item_id); else n.add(g.row.item_id); setOpen(n); }}>{isOpen ? <ChevronDown className="inline h-4 w-4" /> : <ChevronLeft className="inline h-4 w-4" />} {g.row.item_name}</button></td>
                      <td>{itemCode(g.row)}</td><td>{g.rolls}</td><td>{fmt(g.meters)}</td><td>{fmt(g.kg)}</td>
                      <td className="space-x-1 space-x-reverse">
                        <Btn onClick={() => startAction({ kind: 'edit-item', itemId: g.row.item_id, name: g.row.item_name, code: g.row.supplier_code ?? '' })}>تعديل</Btn>
                        <Btn onClick={() => startAction({ kind: 'merge-item', itemId: g.row.item_id, name: g.row.item_name })}>دمج</Btn>
                        <Btn onClick={() => startAction({ kind: 'move-rolls', itemId: g.row.item_id, colorId: null })}>نقل أتواب</Btn>
                        {g.rolls === 0 && g.row.item_active && <Btn danger onClick={() => startAction({ kind: 'deactivate', entity: 'item', id: g.row.item_id, name: g.row.item_name })}>تعطيل</Btn>}
                      </td>
                    </tr>
                    {isOpen && g.colors.map((c) => (
                      <tr key={`${g.row.item_id}-${c.color_id}`} className="border-b">
                        <td className="pr-8">{c.name_ar || c.name_tr}</td><td>{c.color_code || c.supplier_color_code}</td><td>{c.rolls}</td><td>{fmt(c.meters)}</td><td>{fmt(c.kg)}</td>
                        <td className="space-x-1 space-x-reverse">
                          <Btn onClick={() => startAction({ kind: 'edit-color', colorId: c.color_id!, nameAr: c.name_ar ?? '', code: c.color_code ?? '' })}>تعديل</Btn>
                          <Btn onClick={() => startAction({ kind: 'merge-color', colorId: c.color_id!, itemId: g.row.item_id, name: c.name_ar ?? '' })}>دمج</Btn>
                          <Btn onClick={() => startAction({ kind: 'move-rolls', itemId: g.row.item_id, colorId: c.color_id })}>عرض/نقل الأتواب</Btn>
                        </td>
                      </tr>
                    ))}
                  </>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-1 text-sm">
          {findings.length === 0 && !busy && <div className="flex items-center gap-2 text-green-700"><CheckCircle2 className="h-4 w-4" /> لا ملاحظات</div>}
          {findings.map((f, i) => (
            <div key={i} className="flex items-center gap-2 border-b py-1">
              <AlertTriangle className={`h-4 w-4 ${f.severity === 'conflict' ? 'text-red-600' : f.severity === 'review' ? 'text-amber-600' : 'text-slate-400'}`} />
              <span className="w-48 text-slate-500">{KIND_LABEL[f.kind] ?? f.kind}</span><span className="flex-1">{f.message}</span><span>{f.rolls} توب</span>
              {f.itemIds.length === 2 && <Btn onClick={() => { setTab('tree'); startAction({ kind: 'merge-item', itemId: f.itemIds[0], name: itemName(f.itemIds[0]) }); setTargetItem(f.itemIds[1]); }}>دمج…</Btn>}
              {f.kind === 'UNUSED_ITEM' && <Btn danger onClick={() => { setTab('tree'); startAction({ kind: 'deactivate', entity: 'item', id: f.itemIds[0], name: itemName(f.itemIds[0]) }); }}>تعطيل</Btn>}
            </div>
          ))}
        </div>
      )}

      {tab === 'correction' && (
        <div className="space-y-3 text-sm">
          <p>يُحسب من تدقيق الاستيراد: الحالات المؤكدة فقط (ثقة عالية، بلا تعارض في المصدر). لا يُغيَّر أي باركود أو كمية أو تكلفة.</p>
          <Btn onClick={() => void guard(async () => { setPlan(await taxonomyApi.plan()); setExcluded(new Set()); })}>حساب الخطة</Btn>
          {plan && (
            <>
              <div>مؤهل للتصحيح: <b>{plan.eligibleRolls}</b> توب في {plan.groups.length} مجموعة — مستبعد: <b>{plan.excluded.length}</b></div>
              <div className="max-h-72 overflow-auto rounded border">
                {plan.groups.map((g) => (
                  <label key={g.key} className="flex gap-3 border-b px-2 py-1">
                    <input type="checkbox" checked={!g.rollIds.every((id) => excluded.has(id))} onChange={(e) => { const n = new Set(excluded); g.rollIds.forEach((id) => (e.target.checked ? n.delete(id) : n.add(id))); setExcluded(n); }} />
                    <span className="flex-1">{g.itemName} / {g.itemCode} — {g.colorName} / {g.colorCode}</span>
                    <span className="text-slate-500">من: {g.fromItems.join('، ')}</span><span>{g.rollIds.length} توب — {fmt(g.meters)} م</span>
                  </label>
                ))}
              </div>
              <input className="w-full rounded border px-2 py-1" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب التصحيح (إلزامي)" />
              <Btn onClick={() => void guard(async () => {
                if (reason.trim().length < 3) throw new Error('اكتب سبب العملية');
                const r = await taxonomyApi.applyCorrection(reason, [...excluded]);
                setMsg({ ok: true, text: `نُفّذت ${r.operations.length} عملية؛ تخطّي ${r.skipped.length}` });
                setPlan(await taxonomyApi.plan());
              })}>اعتماد وتنفيذ المحدَّد</Btn>
              <details><summary>المستبعدة ({plan.excluded.length})</summary>
                {plan.excluded.slice(0, 500).map((e, i) => <div key={i} className="border-b py-0.5">{e.barcode} — {e.reason}</div>)}</details>
            </>
          )}
        </div>
      )}

      {tab === 'log' && (
        <table className="w-full text-sm">
          <thead><tr className="border-b text-right text-slate-500"><th>التاريخ</th><th>النوع</th><th>السبب</th><th>الأتواب</th><th>الحالة</th><th /></tr></thead>
          <tbody>
            {ops.map((o) => (
              <tr key={o.id} className="border-b">
                <td>{new Date(o.created_at).toLocaleString('ar')}</td><td>{o.op_type}</td><td>{o.reason}</td>
                <td>{String((o.summary as { rolls?: number; movedRolls?: number }).rolls ?? (o.summary as { movedRolls?: number }).movedRolls ?? '')}</td>
                <td>{o.status === 'UNDONE' ? 'متراجَع عنها' : 'منفّذة'}</td>
                <td>{o.status === 'APPLIED' && <Btn onClick={() => void guard(async () => { await taxonomyApi.undo(o.id); setOps(await taxonomyApi.operations()); await loadTree(); setMsg({ ok: true, text: 'تم التراجع' }); })}><RotateCcw className="inline h-3 w-3" /> تراجع</Btn>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
