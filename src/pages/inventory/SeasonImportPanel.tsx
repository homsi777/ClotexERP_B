import React, { useEffect, useMemo, useState } from 'react';
import { Sun, Snowflake, HelpCircle } from 'lucide-react';
import { listPatterns, lookupItemSeasons, SEASON_LABELS, SEASON_ORDER, type FabricPattern, type FabricSeason } from '../../lib/api/seasonApi';

export interface SeasonGroupRow { itemName: string; itemCode?: string; quantity?: number; unit?: string }
/** تصنيف خامة/كود بالاستيراد: الموسم والنمط محوران مستقلان (patternId=null = غير مصنف). */
export type ImportStage = 'RAW' | 'FINISHED';
export interface ImportClass { season: FabricSeason; patternId: string | null; fabricStage: ImportStage | null }

export const seasonGroupKey = (name: string, code?: string) => `${String(name).trim().toLowerCase()}||${String(code ?? '').trim().toLowerCase()}`;

interface Props {
  rows: SeasonGroupRow[];
  value: Record<string, ImportClass>;
  onChange: (next: Record<string, ImportClass>) => void;
  /** تأكيد صريح لتغيير تصنيف خامات موجودة ومصنَّفة مسبقاً (للموسم والنمط معاً). */
  overwrite: boolean;
  onOverwriteChange: (v: boolean) => void;
  onConflictsChange?: (n: number) => void;
  /** عدد الخامات/الأكواد بلا نوع قماش (خام/جاهز) — الاستيراد ممنوع حتى يصير 0. */
  onMissingStageChange?: (n: number) => void;
}

const UNC: ImportClass = { season: 'UNCLASSIFIED', patternId: null, fabricStage: null };

/**
 * تصنيف الموسم ونمط القماش ضمن معاينة الاستيراد الحالية (داخلي، بلا أعمدة إضافية بالملف): يجمع الخامات وأكوادها
 * بسطر واحد مع عدد الأتواب والكميات، ولكل سطر قائمتا موسم ونمط، مع أدوات جماعية مستقلة وملخص قبل التأكيد.
 */
export const SeasonImportPanel: React.FC<Props> = ({ rows, value, onChange, overwrite, onOverwriteChange, onConflictsChange, onMissingStageChange }) => {
  const [patterns, setPatterns] = useState<FabricPattern[]>([]);
  useEffect(() => { void listPatterns().then(setPatterns).catch(() => setPatterns([])); }, []);

  const groups = useMemo(() => {
    const byMaterial = new Map<string, { name: string; codes: Map<string, { code: string; rolls: number; meters: number; kg: number }> }>();
    for (const r of rows) {
      const name = String(r.itemName ?? '').trim();
      if (!name) continue;
      const mk = name.toLowerCase();
      const code = String(r.itemCode ?? '').trim();
      const m = byMaterial.get(mk) ?? { name, codes: new Map() };
      const ck = code.toLowerCase();
      const c = m.codes.get(ck) ?? { code, rolls: 0, meters: 0, kg: 0 };
      c.rolls += 1;
      const q = Number(r.quantity) || 0;
      if (String(r.unit ?? '').toLowerCase() === 'kg') c.kg += q; else c.meters += q;
      m.codes.set(ck, c);
      byMaterial.set(mk, m);
    }
    return [...byMaterial.values()]
      .map((m) => ({ name: m.name, codes: [...m.codes.values()].sort((a, b) => a.code.localeCompare(b.code)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const [existing, setExisting] = useState<Record<string, { season: FabricSeason | null; patternId: string | null } | undefined>>({});
  useEffect(() => {
    let alive = true;
    const items = groups.flatMap((g) => g.codes.map((c) => ({ name: g.name, code: c.code })));
    if (!items.length) { setExisting({}); return; }
    void lookupItemSeasons(items).then((res) => {
      if (!alive) return;
      const m: Record<string, { season: FabricSeason | null; patternId: string | null }> = {};
      const init: Record<string, ImportClass> = {};
      for (const x of res) {
        const k = seasonGroupKey(x.name, x.code);
        m[k] = { season: x.season, patternId: x.patternId };
        // الكود الموجود: يظهر تصنيفه الحالي تلقائياً كاختيار مبدئي (لا يتغير دون تأكيد)
        if (x.season) init[k] = { season: x.season, patternId: x.patternId ?? null, fabricStage: null };
      }
      setExisting(m);
      if (Object.keys(init).length) onChange({ ...init, ...value });
    }).catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  const clsOf = (name: string, code: string): ImportClass => value[seasonGroupKey(name, code)] ?? UNC;
  const patchMany = (pairs: Array<{ name: string; code: string }>, patch: Partial<ImportClass>) => {
    const next = { ...value };
    for (const p of pairs) { const k = seasonGroupKey(p.name, p.code); next[k] = { ...(next[k] ?? UNC), ...patch }; }
    onChange(next);
  };
  const all = groups.flatMap((g) => g.codes.map((c) => ({ name: g.name, code: c.code })));

  // التعارض: موجود ومصنَّف (موسم أو نمط) ويختلف عمّا اخترته
  const conflicts = all.filter((p) => {
    const cur = existing[seasonGroupKey(p.name, p.code)];
    if (!cur) return false;
    const c = clsOf(p.name, p.code);
    const seasonDiff = cur.season && cur.season !== 'UNCLASSIFIED' && cur.season !== c.season;
    const patternDiff = cur.patternId && cur.patternId !== c.patternId;
    return Boolean(seasonDiff || patternDiff);
  }).length;
  useEffect(() => { onConflictsChange?.(conflicts); }, [conflicts, onConflictsChange]);
  const missingStage = all.filter((p) => !clsOf(p.name, p.code).fabricStage).length;
  useEffect(() => { onMissingStageChange?.(missingStage); }, [missingStage, onMissingStageChange]);

  const tally = (pick: (c: ImportClass) => string | null) => {
    const m = new Map<string, { items: number; rolls: number; meters: number; kg: number }>();
    for (const g of groups) for (const c of g.codes) {
      const k = pick(clsOf(g.name, c.code)) ?? '__none';
      const x = m.get(k) ?? { items: 0, rolls: 0, meters: 0, kg: 0 };
      x.items += 1; x.rolls += c.rolls; x.meters += c.meters; x.kg += c.kg;
      m.set(k, x);
    }
    return m;
  };
  const bySeason = tally((c) => c.season);
  const byPattern = tally((c) => c.patternId);
  const fmtN = (n: number) => n.toLocaleString('en', { maximumFractionDigits: 0 });
  const chip = (label: string, x?: { items: number; rolls: number; meters: number; kg: number }) => (
    <span key={label} className="rounded-full bg-slate-100 px-3 py-1 font-bold text-slate-700">
      {label}: {x?.items ?? 0} خامة/كود — {x?.rolls ?? 0} توب — {fmtN(x?.meters ?? 0)} م{(x?.kg ?? 0) > 0 ? ` — ${fmtN(x!.kg)} كغ` : ''}
    </span>
  );

  const StageSel = ({ v, onPick }: { v: ImportStage | null; onPick: (s: ImportStage | null) => void }) => (
    <select value={v ?? ''} onChange={(e) => onPick((e.target.value || null) as ImportStage | null)} aria-label="نوع القماش"
      className={`rounded-lg border bg-white px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 ${v ? 'border-slate-300' : 'border-red-400'}`}>
      <option value="">— اختر —</option>
      <option value="RAW">خام</option>
      <option value="FINISHED">جاهز</option>
    </select>
  );
  const SeasonSel = ({ v, onPick }: { v: FabricSeason; onPick: (s: FabricSeason) => void }) => (
    <select value={v} onChange={(e) => onPick(e.target.value as FabricSeason)} aria-label="الموسم"
      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500">
      {SEASON_ORDER.map((s) => <option key={s} value={s}>{SEASON_LABELS[s]}</option>)}
    </select>
  );
  const PatternSel = ({ v, onPick }: { v: string | null; onPick: (id: string | null) => void }) => (
    <select value={v ?? ''} onChange={(e) => onPick(e.target.value || null)} aria-label="نمط القماش"
      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500">
      <option value="">غير مصنف</option>
      {patterns.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );

  if (!groups.length) return null;
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="season-import-panel">
      <div>
        <p className="font-bold text-slate-800">تصنيف الموسم ونمط القماش (داخلي)</p>
        <p className="text-xs text-slate-500">اختياري — لا يظهر في أي مستند أو ستيكر. غير المحدد يبقى «غير مصنف». لا حاجة للتعامل مع كل توب.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2">
        <span className="text-xs font-bold text-rose-800">نوع القماش (إلزامي):</span>
        <button type="button" onClick={() => patchMany(all, { fabricStage: 'RAW' })} className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-bold text-stone-800 hover:bg-stone-100">الكل خام</button>
        <button type="button" onClick={() => patchMany(all, { fabricStage: 'FINISHED' })} className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50">الكل جاهز</button>
        {missingStage > 0 && <span className="text-xs font-bold text-red-700">{missingStage} خامة/كود بلا نوع — حدّده قبل الاستيراد</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-500">الموسم للكل:</span>
        <button type="button" onClick={() => patchMany(all, { season: 'SUMMER' })} className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100"><Sun className="h-3.5 w-3.5" />الكل صيفي</button>
        <button type="button" onClick={() => patchMany(all, { season: 'WINTER' })} className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 hover:bg-sky-100"><Snowflake className="h-3.5 w-3.5" />الكل شتوي</button>
        <button type="button" onClick={() => patchMany(all, { season: 'UNCLASSIFIED' })} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"><HelpCircle className="h-3.5 w-3.5" />الكل غير مصنف</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-500">النمط للكل:</span>
        {patterns.map((p) => (
          <button key={p.id} type="button" onClick={() => patchMany(all, { patternId: p.id })} className="rounded-lg border border-violet-300 bg-violet-50 px-3 py-1.5 text-xs font-bold text-violet-800 hover:bg-violet-100">الكل {p.name}</button>
        ))}
        <button type="button" onClick={() => patchMany(all, { patternId: null })} className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100">الكل غير مصنف</button>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {SEASON_ORDER.map((s) => chip(SEASON_LABELS[s], bySeason.get(s)))}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {patterns.map((p) => chip(p.name, byPattern.get(p.id)))}
        {chip('نمط غير مصنف', byPattern.get('__none'))}
      </div>

      <div className="max-h-72 overflow-auto rounded-lg border border-slate-100">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="sticky top-0 bg-slate-50 text-slate-600">
            <tr>
              <th className="p-2 text-right">الخامة</th>
              <th className="p-2 text-right">الكود</th>
              <th className="p-2 text-right">الأتواب</th>
              <th className="p-2 text-right">الحالي</th>
              <th className="p-2 text-right">النوع</th>
              <th className="p-2 text-right">الموسم</th>
              <th className="p-2 text-right">النمط</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => g.codes.map((c, i) => {
              const key = seasonGroupKey(g.name, c.code);
              const cur = existing[key];
              const cls = clsOf(g.name, c.code);
              const curPattern = cur?.patternId ? patterns.find((p) => p.id === cur.patternId)?.name : null;
              return (
                <tr key={key} className="border-t border-slate-100">
                  <td className="p-2 font-bold">{i === 0 ? g.name : ''}</td>
                  <td className="p-2 font-mono" dir="ltr">{c.code || '—'}</td>
                  <td className="p-2">{c.rolls}</td>
                  <td className="p-2 text-xs text-slate-500">
                    {cur === undefined ? '…' : cur.season === null ? 'جديدة' : `${SEASON_LABELS[cur.season]}${curPattern ? ` · ${curPattern}` : ''}`}
                  </td>
                  <td className="p-2">
                    <div className="flex items-center gap-2">
                      <StageSel v={cls.fabricStage} onPick={(st) => patchMany([{ name: g.name, code: c.code }], { fabricStage: st })} />
                      {g.codes.length > 1 && i === 0 && (
                        <button type="button" className="text-[11px] font-semibold text-indigo-700 hover:underline"
                          onClick={() => patchMany(g.codes.map((x) => ({ name: g.name, code: x.code })), { fabricStage: cls.fabricStage })}>
                          على كل أكواد الخامة
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="p-2">
                    <div className="flex items-center gap-2">
                      <SeasonSel v={cls.season} onPick={(s) => patchMany([{ name: g.name, code: c.code }], { season: s })} />
                      {g.codes.length > 1 && i === 0 && (
                        <button type="button" className="text-[11px] font-semibold text-indigo-700 hover:underline"
                          onClick={() => patchMany(g.codes.map((x) => ({ name: g.name, code: x.code })), { season: cls.season })}>
                          على كل أكواد الخامة
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="p-2">
                    <div className="flex items-center gap-2">
                      <PatternSel v={cls.patternId} onPick={(id) => patchMany([{ name: g.name, code: c.code }], { patternId: id })} />
                      {g.codes.length > 1 && i === 0 && (
                        <button type="button" className="text-[11px] font-semibold text-indigo-700 hover:underline"
                          onClick={() => patchMany(g.codes.map((x) => ({ name: g.name, code: x.code })), { patternId: cls.patternId })}>
                          على كل أكواد الخامة
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            }))}
          </tbody>
        </table>
      </div>

      {conflicts > 0 && (
        <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <input type="checkbox" checked={overwrite} onChange={(e) => onOverwriteChange(e.target.checked)} className="mt-1" />
          <span>{conflicts} خامة/كود موجود ومصنَّف مسبقاً بموسم أو نمط مختلف عمّا اخترته. لن يتغير تصنيفها إلا إذا أكّدت صراحةً.</span>
        </label>
      )}
    </div>
  );
};
