import React, { useEffect, useMemo, useState } from 'react';
import { Sun, Snowflake, HelpCircle } from 'lucide-react';
import { lookupItemSeasons, SEASON_LABELS, SEASON_ORDER, type FabricSeason } from '../../lib/api/seasonApi';

export interface SeasonGroupRow { itemName: string; itemCode?: string }

export const seasonGroupKey = (name: string, code?: string) => `${String(name).trim().toLowerCase()}||${String(code ?? '').trim().toLowerCase()}`;

interface Props {
  rows: SeasonGroupRow[];
  /** الموسم المختار لكل (خامة، كود) — غير الموجود = غير مصنف. */
  value: Record<string, FabricSeason>;
  onChange: (next: Record<string, FabricSeason>) => void;
  /** تأكيد صريح لتغيير موسم خامات موجودة ومصنَّفة مسبقاً. */
  overwrite: boolean;
  onOverwriteChange: (v: boolean) => void;
  /** يُبلَّغ بوجود خامات مصنفة مسبقاً سيتغير موسمها (لتعطيل التأكيد حتى الموافقة). */
  onConflictsChange?: (n: number) => void;
}

/**
 * تصنيف الموسم ضمن معاينة الاستيراد الحالية: يستخرج الخامات وأكوادها من الملف كما هو (بلا أعمدة إضافية)،
 * يجمع أتوابها بسطر واحد، ويعرض اختيار موسم لكل خامة وكود مع أزرار جماعية وملخص — داخلي فقط.
 */
export const SeasonImportPanel: React.FC<Props> = ({ rows, value, onChange, overwrite, onOverwriteChange, onConflictsChange }) => {
  const groups = useMemo(() => {
    const byMaterial = new Map<string, { name: string; codes: Map<string, { code: string; rolls: number }> }>();
    for (const r of rows) {
      const name = String(r.itemName ?? '').trim();
      if (!name) continue;
      const mk = name.toLowerCase();
      const code = String(r.itemCode ?? '').trim();
      const m = byMaterial.get(mk) ?? { name, codes: new Map() };
      const ck = code.toLowerCase();
      const c = m.codes.get(ck) ?? { code, rolls: 0 };
      c.rolls += 1;
      m.codes.set(ck, c);
      byMaterial.set(mk, m);
    }
    return [...byMaterial.values()]
      .map((m) => ({ name: m.name, codes: [...m.codes.values()].sort((a, b) => a.code.localeCompare(b.code)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const [existing, setExisting] = useState<Record<string, FabricSeason | null>>({});
  useEffect(() => {
    let alive = true;
    const items = groups.flatMap((g) => g.codes.map((c) => ({ name: g.name, code: c.code })));
    if (!items.length) { setExisting({}); return; }
    void lookupItemSeasons(items).then((res) => {
      if (!alive) return;
      const m: Record<string, FabricSeason | null> = {};
      for (const x of res) m[seasonGroupKey(x.name, x.code)] = x.season;
      setExisting(m);
      // الكود الموجود وله موسم: يظهر تصنيفه الحالي تلقائياً كاختيار مبدئي (لا تغيير)
      const init: Record<string, FabricSeason> = {};
      for (const x of res) if (x.season && x.season !== 'UNCLASSIFIED') init[seasonGroupKey(x.name, x.code)] = x.season;
      if (Object.keys(init).length) onChange({ ...init, ...value });
    }).catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  const seasonOf = (name: string, code: string): FabricSeason => value[seasonGroupKey(name, code)] ?? 'UNCLASSIFIED';
  const setMany = (pairs: Array<{ name: string; code: string }>, s: FabricSeason) => {
    const next = { ...value };
    for (const p of pairs) next[seasonGroupKey(p.name, p.code)] = s;
    onChange(next);
  };
  const all = groups.flatMap((g) => g.codes.map((c) => ({ name: g.name, code: c.code })));

  const conflicts = all.filter((p) => {
    const cur = existing[seasonGroupKey(p.name, p.code)];
    return cur && cur !== 'UNCLASSIFIED' && cur !== seasonOf(p.name, p.code);
  }).length;
  useEffect(() => { onConflictsChange?.(conflicts); }, [conflicts, onConflictsChange]);

  const summary = SEASON_ORDER.map((s) => {
    let items = 0, rolls = 0;
    for (const g of groups) for (const c of g.codes) if (seasonOf(g.name, c.code) === s) { items += 1; rolls += c.rolls; }
    return { s, items, rolls };
  });

  const Select = ({ v, onPick }: { v: FabricSeason; onPick: (s: FabricSeason) => void }) => (
    <select value={v} onChange={(e) => onPick(e.target.value as FabricSeason)} aria-label="الموسم"
      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500">
      {SEASON_ORDER.map((s) => <option key={s} value={s}>{SEASON_LABELS[s]}</option>)}
    </select>
  );

  if (!groups.length) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3" data-testid="season-import-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-bold text-slate-800">تصنيف الموسم (داخلي)</p>
          <p className="text-xs text-slate-500">اختياري — لا يظهر في أي مستند أو ستيكر. الخامات غير المحددة تبقى «غير مصنف».</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setMany(all, 'SUMMER')} className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100"><Sun className="h-3.5 w-3.5" />تصنيف الكل صيفي</button>
          <button type="button" onClick={() => setMany(all, 'WINTER')} className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 hover:bg-sky-100"><Snowflake className="h-3.5 w-3.5" />تصنيف الكل شتوي</button>
          <button type="button" onClick={() => setMany(all, 'UNCLASSIFIED')} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"><HelpCircle className="h-3.5 w-3.5" />تصنيف الكل غير مصنف</button>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 text-xs">
        {summary.map((x) => (
          <span key={x.s} className="rounded-full bg-slate-100 px-3 py-1 font-bold text-slate-700">
            {SEASON_LABELS[x.s]}: {x.items} خامة/كود — {x.rolls} توب
          </span>
        ))}
      </div>

      <div className="max-h-72 overflow-auto rounded-lg border border-slate-100">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="sticky top-0 bg-slate-50 text-slate-600">
            <tr>
              <th className="p-2 text-right">الخامة</th>
              <th className="p-2 text-right">الكود</th>
              <th className="p-2 text-right">عدد الأتواب</th>
              <th className="p-2 text-right">الحالي</th>
              <th className="p-2 text-right">الموسم</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <React.Fragment key={g.name}>
                {g.codes.map((c, i) => {
                  const cur = existing[seasonGroupKey(g.name, c.code)];
                  return (
                    <tr key={c.code} className="border-t border-slate-100">
                      <td className="p-2 font-bold">{i === 0 ? g.name : ''}</td>
                      <td className="p-2 font-mono" dir="ltr">{c.code || '—'}</td>
                      <td className="p-2">{c.rolls}</td>
                      <td className="p-2 text-xs text-slate-500">{cur === undefined ? '…' : cur === null ? 'جديدة' : SEASON_LABELS[cur]}</td>
                      <td className="p-2">
                        <div className="flex items-center gap-2">
                          <Select v={seasonOf(g.name, c.code)} onPick={(s) => setMany([{ name: g.name, code: c.code }], s)} />
                          {g.codes.length > 1 && i === 0 && (
                            <button type="button" className="text-[11px] font-semibold text-indigo-700 hover:underline"
                              onClick={() => setMany(g.codes.map((x) => ({ name: g.name, code: x.code })), seasonOf(g.name, c.code))}>
                              تطبيق على كل أكواد الخامة
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {conflicts > 0 && (
        <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <input type="checkbox" checked={overwrite} onChange={(e) => onOverwriteChange(e.target.checked)} className="mt-1" />
          <span>
            {conflicts} خامة/كود موجود ومصنَّف مسبقاً بموسم مختلف عمّا اخترته. لن يتغير تصنيفها إلا إذا أكّدت صراحةً.
          </span>
        </label>
      )}
    </div>
  );
};
