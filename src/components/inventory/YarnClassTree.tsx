import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, Plus, Pencil, Power } from 'lucide-react';
import { createYarnCategory, getYarnTree, resolveYarnClassification, toggleYarnCategory, updateYarnCategory, type YarnCategoryNode } from '../../lib/api/yarnCategoriesApi';

const LEVELS = ['اسم الخيط', 'كود الخيط', 'لون الخيط', 'كود اللون'];

/**
 * شجرة تصنيفات الخيط (مثل شجرة الأقمشة ومستقلة عنها): اسم الخيط ← كود الخيط ← اللون ← كود اللون.
 * من أي مسار كامل يمكن إنشاء/ربط صنف خيط وزني (كغ) ولونه، دون تعديل أي صنف قائم.
 */
export function YarnClassTree({ onItemResolved }: { onItemResolved?: () => void }) {
  const [tree, setTree] = useState<YarnCategoryNode[]>([]), [open, setOpen] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<{ parent: string | null; level: number } | null>(null), [editing, setEditing] = useState<string | null>(null);
  const [f, setF] = useState({ name: '', code: '' }), [err, setErr] = useState(''), [ok, setOk] = useState('');
  const load = useCallback(async () => { try { setTree(await getYarnTree(true).then(flat => build(flat))); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التحميل'); } }, []);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, msg = '') => { setErr(''); setOk(''); try { await fn(); if (msg) setOk(msg); setAdding(null); setEditing(null); setF({ name: '', code: '' }); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر التنفيذ'); } };
  const toggleOpen = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const resolve = (path: YarnCategoryNode[]) => act(async () => {
    const r = await resolveYarnClassification({ level1CategoryId: path[0].id, level2CategoryId: path[1].id, level3CategoryId: path[2]?.id, level4CategoryId: path[3]?.id });
    setOk(`${r.created.item ? 'أُنشئ' : 'رُبط'} صنف الخيط «${r.itemName} — ${r.itemCode}»${path[2] ? (r.created.color ? ' مع لون جديد' : ' مع لون موجود') : ''}`);
    onItemResolved?.();
  });
  const form = (label: string, onSave: () => void) => <div className="flex flex-wrap items-center gap-2 rounded bg-indigo-50 p-2 text-sm">
    <b>{label}</b><input className="rounded border p-1" placeholder="الاسم" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /><input className="w-32 rounded border p-1" placeholder="الكود" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} dir="ltr" />
    <button type="button" disabled={!f.name.trim() && !f.code.trim()} className="rounded bg-indigo-600 px-3 py-1 font-bold text-white disabled:opacity-50" onClick={onSave}>حفظ</button><button type="button" className="rounded border px-3 py-1" onClick={() => { setAdding(null); setEditing(null); }}>إلغاء</button></div>;
  const node = (n: YarnCategoryNode, level: number, path: YarnCategoryNode[]): React.ReactElement => {
    const here = [...path, n], kids = n.children ?? [], isOpen = open.has(n.id);
    return <li key={n.id} className="py-0.5">
      <div className={`flex flex-wrap items-center gap-2 rounded px-2 py-1 ${n.is_active ? 'bg-slate-50' : 'bg-slate-100 opacity-60'}`}>
        <button type="button" aria-label="فتح/إغلاق" className="text-slate-500" onClick={() => toggleOpen(n.id)}>{kids.length ? (isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />) : <span className="inline-block w-4" />}</button>
        <span className="rounded bg-white px-1 text-[10px] font-bold text-slate-500">{LEVELS[level]}</span>
        <span className="font-bold">{n.name || '—'}</span>{n.code && <span className="font-mono text-xs text-slate-600" dir="ltr">{n.code}</span>}{!n.is_active && <span className="text-xs text-rose-600">موقوف</span>}
        <span className="ms-auto flex items-center gap-1">
          {level < 3 && <button type="button" title={`إضافة ${LEVELS[level + 1]}`} className="rounded border bg-white p-1 text-indigo-700" onClick={() => { setAdding({ parent: n.id, level: level + 1 }); setEditing(null); setOpen((s) => new Set(s).add(n.id)); }}><Plus className="h-3.5 w-3.5" /></button>}
          <button type="button" title="تعديل" className="rounded border bg-white p-1" onClick={() => { setEditing(n.id); setAdding(null); setF({ name: n.name, code: n.code }); }}><Pencil className="h-3.5 w-3.5" /></button>
          <button type="button" title={n.is_active ? 'إيقاف' : 'تفعيل'} className="rounded border bg-white p-1" onClick={() => void act(() => toggleYarnCategory(n.id))}><Power className="h-3.5 w-3.5" /></button>
          {level >= 1 && n.is_active && <button type="button" className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white" onClick={() => void resolve(here)}>{level === 1 ? 'إنشاء/ربط صنف الخيط' : 'إنشاء/ربط الصنف + اللون'}</button>}
        </span>
      </div>
      {editing === n.id && <div className="mt-1 ms-6">{form('تعديل', () => void act(() => updateYarnCategory(n.id, { name: f.name.trim(), code: f.code.trim() }), 'تم الحفظ'))}</div>}
      {adding?.parent === n.id && <div className="mt-1 ms-6">{form(`إضافة ${LEVELS[adding.level]}`, () => void act(() => createYarnCategory({ name: f.name.trim() || undefined, code: f.code.trim() || undefined, parent_id: n.id }), 'تمت الإضافة'))}</div>}
      {isOpen && kids.length > 0 && <ul className="ms-6 border-s ps-2">{kids.map((k) => node(k, level + 1, here))}</ul>}
    </li>;
  };
  return <div className="space-y-2 rounded-xl border bg-white p-4" dir="rtl">
    <div className="flex items-center justify-between"><h3 className="font-black text-slate-900">شجرة تصنيفات الخيط</h3><button type="button" className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-bold text-white" onClick={() => { setAdding({ parent: null, level: 0 }); setEditing(null); }}><Plus className="h-4 w-4" /> اسم خيط جديد</button></div>
    <p className="text-xs text-slate-500">اسم الخيط ← كود الخيط (النمرة/المواصفة) ← لون الخيط ← كود اللون. مستقلة عن تصنيفات الأقمشة. «إنشاء/ربط» ينشئ صنف خيط وزنياً ولونه أو يستخدم الموجود، ولا يعدّل أي صنف قائم.</p>
    {err && <div role="alert" className="rounded bg-rose-50 p-2 text-sm font-bold text-rose-700">{err}</div>}{ok && <div role="status" className="rounded bg-emerald-50 p-2 text-sm font-bold text-emerald-700">{ok}</div>}
    {adding?.parent === null && form('إضافة اسم خيط', () => void act(() => createYarnCategory({ name: f.name.trim() || undefined, code: f.code.trim() || undefined }), 'تمت الإضافة'))}
    <ul>{tree.map((n) => node(n, 0, []))}{!tree.length && <li className="p-4 text-center text-sm text-slate-500">لا تصنيفات بعد. ابدأ بإضافة اسم خيط (مثل: قطن مسرح).</li>}</ul>
  </div>;
}

function build(flat: YarnCategoryNode[]): YarnCategoryNode[] {
  const map = new Map(flat.map((r) => [r.id, { ...r, children: [] as YarnCategoryNode[] }]));
  const roots: YarnCategoryNode[] = [];
  for (const r of flat) { const n = map.get(r.id)!; if (r.parent_id && map.has(r.parent_id)) map.get(r.parent_id)!.children!.push(n); else roots.push(n); }
  return roots;
}
