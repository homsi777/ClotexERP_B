/**
 * تنظيف شجرة التصنيفات لشركة واحدة (انظر taxonomyCleanupService). معاينة افتراضياً (تنفيذ كامل ثم ROLLBACK):
 *   npx tsx src/scripts/taxonomyCleanup.ts --company <uuid> --codes V1000,V1001,V1002 [--out report.json]
 *   npx tsx src/scripts/taxonomyCleanup.ts --company <uuid> --codes V1000,V1001,V1002 --apply --key <مفتاح فريد>
 * يستخدم DATABASE_URL. لا يمسّ الأتواب (كميات/تكاليف/باركودات/حالات).
 */
import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runTaxonomyCleanup, restoreTaxonomyCleanup } from '../services/taxonomyCleanupService.js';
import { syncCategoriesFromMaterials } from '../services/fabricCategorySyncService.js';

const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const company = arg('--company') ?? (console.error('حدّد --company'), process.exit(1));
const apply = process.argv.includes('--apply');
const codes = (arg('--codes') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const out = arg('--out');
const key = arg('--key') ?? `taxonomy-cleanup-${apply ? 'apply' : 'preview'}-${randomUUID()}`;

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

/** بصمة الجداول التي يجب ألا يمسّها التنظيف أبداً (أتواب/كارتيلات/أوردرات/فواتير/حجوزات). */
const GUARDED = ['fabric_rolls', 'cartela_labels', 'cartela_label_colors', 'customer_order_lines', 'sales_invoice_lines', 'inventory_roll_reservations'];
async function fingerprint(): Promise<Record<string, string>> {
  const o: Record<string, string> = {};
  for (const t of GUARDED) {
    const r = await db.query(`SELECT count(*)::text n, COALESCE(md5(string_agg(x.t, '|' ORDER BY x.t)),'') h FROM (SELECT r::text AS t FROM ${t} r WHERE company_id=$1) x`, [company]);
    o[t] = `${r.rows[0].n}:${r.rows[0].h}`;
  }
  return o;
}

const restoreOp = arg('--restore');
if (restoreOp) {
  try {
    await db.query('BEGIN');
    const r = await restoreTaxonomyCleanup(db as unknown as import('pg').PoolClient, company, restoreOp);
    await db.query('COMMIT'); console.log('استُعيد:', JSON.stringify(r));
  } catch (e) { await db.query('ROLLBACK').catch(() => undefined); console.error('فشل الاستعادة:', (e as Error).message); process.exitCode = 1; }
  await db.end(); process.exit(process.exitCode ?? 0);
}
try {
  await db.query('BEGIN');
  const before = await fingerprint();
  const report = await runTaxonomyCleanup(db as unknown as import('pg').PoolClient, {
    companyId: company, userId: null, requestKey: key, wrongColorCodes: codes,
    reason: 'تنظيف شجرة التصنيفات: بقايا التصحيحات السابقة (أكواد ألوان زائدة/دسانات قديمة) — الحالات المؤكدة فقط',
  }, !apply);
  const after = await fingerprint();
  const diff = GUARDED.filter((t) => before[t] !== after[t]);
  if (diff.length) throw new Error(`اختلاف غير متوقع في: ${diff.join(', ')} — تراجع كامل`);
  console.log('سلامة البيانات المحمية (أتواب/كارتيلات/أوردرات/فواتير/حجوزات): مطابقة قبل/بعد —', Object.entries(after).map(([t, v]) => `${t}=${v.split(':')[0]}`).join(' '));
  // المزامنة بعد التنظيف: لا يجوز أن تُعيد أي عقدة محذوفة (تُجرَّب ثم يُتراجع عنها)
  await db.query('SAVEPOINT sync_check');
  const removedNames = new Set(report.removed.treeNodes.map((n: { path: string }) => n.path));
  const beforeIds = new Set((await db.query('SELECT id FROM fabric_categories WHERE company_id=$1', [company])).rows.map((r) => r.id as string));
  const syncRes = await syncCategoriesFromMaterials(db as unknown as import('pg').PoolClient, company);
  const created = (await db.query(`SELECT d.id, concat_ws(' ← ',a.name,b.name,c.name,d.name) p FROM fabric_categories d
     LEFT JOIN fabric_categories c ON c.id=d.parent_id LEFT JOIN fabric_categories b ON b.id=c.parent_id LEFT JOIN fabric_categories a ON a.id=b.parent_id WHERE d.company_id=$1`, [company])).rows
    .filter((r) => !beforeIds.has(r.id));
  const revived = created.filter((r) => removedNames.has(r.p));
  console.log(`المزامنة بعد التنظيف ستنشئ ${syncRes.totalCreated} عقدة (غير محفوظة هنا) | عادت منها عقد محذوفة: ${revived.length}`);
  for (const r of created) console.log('  + ستُنشأ:', r.p);
  if (revived.length) throw new Error(`المزامنة تُعيد عقداً محذوفة: ${revived.slice(0, 5).map((r) => r.p).join(' | ')} — تراجع كامل`);
  await db.query('ROLLBACK TO SAVEPOINT sync_check');
  if (apply) { await db.query('COMMIT'); console.log('نُفّذ وحُفظ. العملية:', report.operationId); }
  else { await db.query('ROLLBACK'); console.log('معاينة فقط — تم التراجع عن كل شيء.'); }
  console.log(JSON.stringify(report.counts, null, 1));
  console.log('مراجعة يدوية:', report.review.length, ' | خامات فارغة محفوظة:', report.preservedEmptyItems);
  if (out) writeFileSync(out, JSON.stringify(report, null, 1), 'utf8');
} catch (e) {
  await db.query('ROLLBACK').catch(() => undefined);
  console.error('فشل:', (e as Error).message); process.exitCode = 1;
} finally { await db.end(); }
