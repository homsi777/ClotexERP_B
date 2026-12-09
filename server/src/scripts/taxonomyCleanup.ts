/**
 * تنظيف شجرة التصنيفات لشركة واحدة (انظر taxonomyCleanupService). معاينة افتراضياً (تنفيذ كامل ثم ROLLBACK):
 *   npx tsx src/scripts/taxonomyCleanup.ts --company <uuid> --codes V1000,V1001,V1002 [--out report.json]
 *   npx tsx src/scripts/taxonomyCleanup.ts --company <uuid> --codes V1000,V1001,V1002 --apply --key <مفتاح فريد>
 * يستخدم DATABASE_URL. لا يمسّ الأتواب (كميات/تكاليف/باركودات/حالات).
 */
import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runTaxonomyCleanup } from '../services/taxonomyCleanupService.js';

const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const company = arg('--company') ?? (console.error('حدّد --company'), process.exit(1));
const apply = process.argv.includes('--apply');
const codes = (arg('--codes') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const out = arg('--out');
const key = arg('--key') ?? `taxonomy-cleanup-${apply ? 'apply' : 'preview'}-${randomUUID()}`;

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query('BEGIN');
  const report = await runTaxonomyCleanup(db as unknown as import('pg').PoolClient, {
    companyId: company, userId: null, requestKey: key, wrongColorCodes: codes,
    reason: 'تنظيف شجرة التصنيفات: بقايا التصحيحات السابقة (أكواد ألوان زائدة/دسانات قديمة) — الحالات المؤكدة فقط',
  }, !apply);
  if (apply) { await db.query('COMMIT'); console.log('نُفّذ وحُفظ. العملية:', report.operationId); }
  else { await db.query('ROLLBACK'); console.log('معاينة فقط — تم التراجع عن كل شيء.'); }
  console.log(JSON.stringify(report.counts, null, 1));
  console.log('مراجعة يدوية:', report.review.length, ' | خامات فارغة محفوظة:', report.preservedEmptyItems);
  if (out) writeFileSync(out, JSON.stringify(report, null, 1), 'utf8');
} catch (e) {
  await db.query('ROLLBACK').catch(() => undefined);
  console.error('فشل:', (e as Error).message); process.exitCode = 1;
} finally { await db.end(); }
