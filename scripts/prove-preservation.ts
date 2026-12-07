/**
 * إثبات المحافظة على المخزون: يقارن النسخة الاحتياطية (قبل التصحيح، مستعادة محلياً) بالإنتاج الحالي (قراءة فقط عبر النفق).
 *   npx tsx scripts/prove-preservation.ts --company <egypt-uuid> [--bk-url-file <path>]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const egypt = arg('--company') ?? (console.error('حدّد --company'), process.exit(1));
const roUrl = new URL((process.env.CLOTEX_AUDIT_RO_URL ?? fs.readFileSync(path.join(os.homedir(), '.clotex-audit-ro.url'), 'utf8')).trim());
if (roUrl.port !== '5433' || decodeURIComponent(roUrl.username) !== 'clotex_audit_ro') { console.error('اتصال القراءة مرفوض'); process.exit(1); }
const bkUrl = new URL(fs.readFileSync(arg('--bk-url-file') ?? path.join(os.homedir(), '.bk-proof.url'), 'utf8').trim());
if (bkUrl.port !== '55483') { console.error('النسخة الاحتياطية المستعادة يجب أن تكون محلية 55483'); process.exit(1); }

const COLS = 'id, company_id, barcode, item_id, color_id, variant_id, length_m, actual_weight_kg, unit_cost, currency_code, status, warehouse_id, location_id, lot_no, import_batch_id';
const prod = new pg.Client({ connectionString: roUrl.href }), bk = new pg.Client({ connectionString: bkUrl.href });
await prod.connect(); await bk.connect();
await prod.query('SET default_transaction_read_only = on'); await prod.query('BEGIN READ ONLY');
const load = async (c: pg.Client) => {
  const rolls = (await c.query(`SELECT ${COLS} FROM fabric_rolls ORDER BY id`)).rows;
  const names = new Map<string, string>();
  for (const r of (await c.query(`SELECT i.id, i.name || ' / ' || COALESCE(NULLIF(i.supplier_code,''), i.internal_code) AS n FROM fabric_items i`)).rows) names.set(r.id, r.n);
  const colors = new Map<string, string>();
  for (const r of (await c.query(`SELECT id, COALESCE(NULLIF(name_ar,''), name_tr, '') || ' / ' || COALESCE(NULLIF(color_code,''), supplier_color_code, '') AS n FROM fabric_colors`)).rows) colors.set(r.id, r.n);
  const mv = (await c.query(`SELECT company_id, count(*)::int n FROM inventory_movements GROUP BY 1`)).rows;
  const companies = (await c.query(`SELECT id, name FROM companies`)).rows;
  return { rolls, names, colors, mv: new Map(mv.map((x) => [x.company_id, x.n as number])), companies };
};
const before = await load(bk), after = await load(prod);
await prod.query('ROLLBACK');

const FIXED = ['barcode', 'length_m', 'actual_weight_kg', 'unit_cost', 'currency_code', 'status', 'warehouse_id', 'location_id', 'lot_no', 'import_batch_id'] as const;
const key = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const aMap = new Map(after.rolls.map((r) => [r.id, r]));
const bMap = new Map(before.rolls.map((r) => [r.id, r]));
const report: Record<string, any> = { createdAt: new Date().toISOString(), note: 'قبل = نسخة pg_dump قبل التصحيح (2026-12-07 18:16 UTC)، بعد = الإنتاج الحالي', companies: [] };
const changedRows: any[] = [];
for (const co of before.companies) {
  const isEgypt = co.id === egypt;
  const b = before.rolls.filter((r) => r.company_id === co.id), a = after.rolls.filter((r) => r.company_id === co.id);
  const sum = (rows: any[], f: (r: any) => number) => rows.reduce((s, r) => s + f(r), 0);
  const val = (rows: any[]) => sum(rows, (r) => Number(r.length_m || 0) * Number(r.unit_cost || 0));
  let fixedChanged = 0, linkChanged = 0, missing = 0, added = 0, idBarcodeChanged = 0;
  const fixedDiffs: string[] = [];
  for (const r of b) {
    const x = aMap.get(r.id);
    if (!x) { missing += 1; continue; }
    if (key(x.barcode) !== key(r.barcode)) idBarcodeChanged += 1;
    if (FIXED.some((f) => key(x[f]) !== key(r[f]))) { fixedChanged += 1; if (fixedDiffs.length < 5) fixedDiffs.push(`${r.barcode}: ${FIXED.filter((f) => key(x[f]) !== key(r[f])).join(',')}`); }
    if (key(x.item_id) !== key(r.item_id) || key(x.color_id) !== key(r.color_id)) {
      linkChanged += 1;
      if (isEgypt) changedRows.push({ باركود: r.barcode, الخامة_قبل: before.names.get(r.item_id) ?? '', اللون_قبل: before.colors.get(r.color_id) ?? '',
        الخامة_بعد: after.names.get(x.item_id) ?? '', اللون_بعد: after.colors.get(x.color_id) ?? '', متر: Number(r.length_m) });
    }
  }
  for (const r of a) if (!bMap.has(r.id)) added += 1;
  report.companies.push({
    id: co.id, name: co.name, isEgypt,
    rolls: [b.length, a.length], meters: [sum(b, (r) => Number(r.length_m || 0)), sum(a, (r) => Number(r.length_m || 0))],
    kg: [sum(b, (r) => Number(r.actual_weight_kg || 0)), sum(a, (r) => Number(r.actual_weight_kg || 0))],
    inventoryValue: [val(b), val(a)], movements: [before.mv.get(co.id) ?? 0, after.mv.get(co.id) ?? 0],
    rollsMissingAfter: missing, rollsAddedSinceBackup: added, barcodeChanged: idBarcodeChanged, fixedFieldsChanged: fixedChanged, fixedDiffSamples: fixedDiffs, classificationLinksChanged: linkChanged,
  });
}
const out = path.join(os.homedir(), 'clotex-audit-reports'); fs.mkdirSync(out, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.writeFileSync(path.join(out, `preservation-proof-${stamp}.json`), JSON.stringify(report, null, 2));
const XLSX = await import('xlsx');
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.companies.map((c: any) => ({
  الشركة: c.name, أتواب_قبل: c.rolls[0], أتواب_بعد: c.rolls[1], أمتار_قبل: c.meters[0], أمتار_بعد: c.meters[1], كغ_قبل: c.kg[0], كغ_بعد: c.kg[1],
  قيمة_قبل: c.inventoryValue[0], قيمة_بعد: c.inventoryValue[1], حركات_قبل: c.movements[0], حركات_بعد: c.movements[1],
  باركود_تغيّر: c.barcodeChanged, حقول_ثابتة_تغيّرت: c.fixedFieldsChanged, أتواب_ناقصة: c.rollsMissingAfter, أتواب_مضافة_بعد_النسخة: c.rollsAddedSinceBackup, ارتباط_تصنيف_تغيّر: c.classificationLinksChanged }))), 'مقارنة');
XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(changedRows), 'أتواب مصر المعاد ربطها');
XLSX.writeFile(wb, path.join(out, `preservation-proof-${stamp}.xlsx`));
console.log(JSON.stringify(report.companies.map((c: any) => ({ name: c.name, rolls: c.rolls, meters: c.meters, kg: c.kg, value: c.inventoryValue, movements: c.movements,
  barcodeChanged: c.barcodeChanged, fixedChanged: c.fixedFieldsChanged, missing: c.rollsMissingAfter, added: c.rollsAddedSinceBackup, linksChanged: c.classificationLinksChanged, diffs: c.fixedDiffSamples })), null, 1));
console.log('xlsx:', path.join(out, `preservation-proof-${stamp}.xlsx`));
await prod.end(); await bk.end();
