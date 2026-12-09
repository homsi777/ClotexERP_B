/**
 * يحوّل ملف معاينة التنظيف (JSON) إلى Excel منظم بصفحات مستقلة.
 * الاستعمال: npx tsx src/scripts/taxonomyCleanupReportXlsx.ts <preview.json> <out.xlsx> [previous.json]
 */
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';

const [, , input, output, previousPath] = process.argv;
if (!input || !output) { console.error('usage: <preview.json> <out.xlsx> [previous.json]'); process.exit(1); }
const r = JSON.parse(readFileSync(input, 'utf8'));
const prev = previousPath ? JSON.parse(readFileSync(previousPath, 'utf8')) : null;
const split = (p: string) => String(p).split(' ← ');
const json = (x: unknown) => (x && typeof x === 'object' && Object.keys(x as object).length ? JSON.stringify(x, null, 0) : '');
const nodes = (lvl: number) => (r.removed.treeNodes as any[]).filter((n) => n.level === lvl);
const RULE_AR: Record<string, string> = {
  MULTI_CODE_EMPTY: 'لون بأكثر من كود — الكود فارغ والآخر مرتبط', STALE_ITEM: 'دسان قديم فارغ بعد نقل/دمج معتمد',
  WRONG_COLOR_CODE: 'كود لون مولَّد خطأً بلا ارتباط', TECHNICAL_DSAN_DUPLICATE: 'دسان تقني (IMP-) مكرر لدسان تجاري موجود',
  MULTI_CODE_EMPTY_TREE: 'كود ثانٍ فارغ لنفس اللون', WRONG_COLOR_CODE_NODE: 'عقدة كود لون مولَّد خطأً', DELETED_ITEM_PATH: 'مسار صنف محذوف',
  EMPTY_NAME: 'اسم خامة فارغ بلا دسانات', ORPHAN_COLOR: 'لون يتيم',
};
const ar = (x: string) => RULE_AR[x] ?? x;
const wb = XLSX.utils.book_new();
const add = (name: string, rows: Record<string, unknown>[]) => {
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ ملاحظة: 'لا توجد حالات' }]);
  const cols = Object.keys(rows[0] ?? { ملاحظة: '' });
  ws['!cols'] = cols.map((c) => ({ wch: Math.min(70, Math.max(c.length + 2, ...rows.slice(0, 200).map((x) => String(x[c] ?? '').length + 2))) }));
  (ws as any)['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
};

add('ملخص', [
  ...Object.entries(r.counts as Record<string, number>).map(([k, v]) => ({ البند: k, العدد: v })),
  { البند: 'خامات فارغة محفوظة', العدد: r.preservedEmptyItems },
  { البند: 'حالات مراجعة يدوية', العدد: r.review.length },
  { البند: 'معاينة فقط (لم يُطبَّق شيء)', العدد: r.dryRun ? 'نعم' : 'لا' },
]);
add('أكواد ألوان للحذف', (r.removed.variants as any[]).filter((v) => v.rule !== 'STALE_ITEM').map((v) => ({
  الخامة: v.item, الدسان: v.dsan, اللون: v.color, 'كود اللون': v.code, القاعدة: ar(v.rule), السبب: v.reason ?? '', الدليل: v.evidence ?? '', الارتباطات: json(v.refs) || 'لا شيء' })));
add('أسماء ألوان للحذف', [
  ...nodes(3).map((n) => { const [m, d, c] = split(n.path); return { المصدر: 'شجرة التصنيفات', الخامة: m, الدسان: d, اللون: c, 'كود اللون': '', القاعدة: ar(n.rule), السبب: n.reason ?? '', الدليل: n.evidence ?? '' }; }),
  ...(r.removed.colors as any[]).map((c) => ({ المصدر: 'جدول الألوان (لون يتيم)', الخامة: '', الدسان: '', اللون: c.name, 'كود اللون': c.code, القاعدة: 'لون يتيم', السبب: c.reason ?? '', الدليل: c.evidence ?? '' })),
]);
add('أكواد دسانات للحذف', nodes(2).map((n) => { const [m, d] = split(n.path); return { الخامة: m, الدسان: d, القاعدة: ar(n.rule), السبب: n.reason ?? '', الدليل: n.evidence ?? '' }; }));
add('أسماء خامات للحذف', nodes(1).map((n) => ({ الخامة: split(n.path)[0], القاعدة: ar(n.rule), السبب: n.reason ?? '', الدليل: n.evidence ?? '' })));
add('خامات ومتغيرات قديمة', [
  ...(r.removed.items as any[]).map((i) => ({ النوع: 'خامة/دسان', الخامة: i.name, الدسان: i.dsan, اللون: '', 'كود اللون': '', 'فعّال': i.active ? 'نعم' : 'لا', المرحلة: i.stage ?? '', السبب: i.reason ?? '', الدليل: i.evidence ?? '', الارتباطات: 'لا شيء' })),
  ...(r.removed.variants as any[]).filter((v) => v.rule === 'STALE_ITEM').map((v) => ({ النوع: 'متغيّر (لون×خامة)', الخامة: v.item, الدسان: v.dsan, اللون: v.color, 'كود اللون': v.code, 'فعّال': v.active ? 'نعم' : 'لا', المرحلة: '', السبب: v.reason ?? '', الدليل: v.evidence ?? '', الارتباطات: 'لا شيء' })),
]);
add('تعطيل بدل الحذف', (r.deactivated as any[]).map((d) => ({ الخامة: d.item, الدسان: d.dsan, اللون: d.color, 'كود اللون': d.code,
  السبب: 'عليه مراجع تاريخية (كارتيلات/سجلات) ولا أتواب — يُعطَّل ويُستبعد من القوائم التشغيلية ويبقى مرجعه التاريخي', الارتباطات: json(d.refs) })));
add('مراجعة يدوية', (r.review as any[]).map((x, i) => ({ '#': i + 1, النوع: x.kind, الوصف: x.label, التفاصيل: json(x.detail), القرار: 'لا يُحذف دون موافقة مستقلة' })));
add('فارغة محفوظة', (r.preservedItems ?? []).map((i: any) => ({ الخامة: i.name, الدسان: i.dsan, 'فعّال': i.active ? 'نعم' : 'لا', المرحلة: i.stage ?? '', السبب: i.reason })));
if (prev) {
  const keys = new Set([...Object.keys(prev.counts), ...Object.keys(r.counts)]);
  add('مقارنة بالمعاينة السابقة', [...keys].map((k) => ({ البند: k, السابقة: prev.counts[k] ?? 0, الحالية: r.counts[k] ?? 0, الفرق: (r.counts[k] ?? 0) - (prev.counts[k] ?? 0) })));
}
XLSX.writeFile(wb, output);
console.log('written', output);
