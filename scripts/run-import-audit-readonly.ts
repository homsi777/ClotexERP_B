/**
 * تشغيل تدقيق الاستيرادات محلياً على قاعدة الإنتاج عبر نفق SSH بصلاحية قراءة فقط.
 *
 * الضمانات (كلها قبل أي استعلام تدقيق):
 *  1) لا يقبل إلا مستخدم قاعدة اسمه clotex_audit_ro (دور بلا أي صلاحية كتابة) — لا يقبل erp_user.
 *  2) لا يقبل إلا اتصالاً محلياً (127.0.0.1:5433 = النفق) — لا اتصال مباشر بالإنترنت.
 *  3) يتحقق أن الدور بلا INSERT/UPDATE/DELETE/TRUNCATE على جداول المخزون وأنه ليس superuser ولا يملك createdb/createrole.
 *  4) يفتح BEGIN READ ONLY ثم يختبر أن الكتابة مرفوضة فعلاً (إنشاء جدول مؤقت يجب أن يفشل بـ 25006) وإلا يتوقف.
 *  5) لا يستورد أي Migration ولا يُهيّئ شيئاً؛ كل ما يُنفَّذ SELECT، وينتهي بـ ROLLBACK.
 *
 * الاستخدام (من جذر المشروع):
 *   npx tsx scripts/run-import-audit-readonly.ts --list-companies
 *   npx tsx scripts/run-import-audit-readonly.ts --company <uuid> [--batch <uuid> ...] [--file "path.xlsx" ...] [--out <dir>]
 * سلسلة الاتصال تُقرأ من متغير CLOTEX_AUDIT_RO_URL أو من ملف --url-file (خارج المشروع) ولا تُطبع أبداً.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { runImportAudit, type UploadedAuditFile } from '../server/src/services/fabricImportAuditService.ts';
import { buildAuditWorkbook } from '../src/lib/inventory/importAuditExcel.ts';

const RO_USER = 'clotex_audit_ro';
const WRITE_PRIVS = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'];
const AUDITED_TABLES = ['purchase_import_batches', 'purchase_import_rows', 'fabric_rolls', 'fabric_items', 'fabric_colors', 'inventory_movements', 'warehouses'];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((v, i) => { if (v === name && process.argv[i + 1]) out.push(process.argv[i + 1]); });
  return out;
}
function fail(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

const urlFile = arg('--url-file') ?? path.join(os.homedir(), '.clotex-audit-ro.url');
const rawUrl = process.env.CLOTEX_AUDIT_RO_URL ?? (fs.existsSync(urlFile) ? fs.readFileSync(urlFile, 'utf8').trim() : '');
if (!rawUrl) fail(`لا توجد سلسلة اتصال: ضع CLOTEX_AUDIT_RO_URL أو ملفاً في ${urlFile}`);
const url = new URL(rawUrl);

// اختبار الأداة نفسها على قاعدة الاختبار المحلية فقط (لا تُستخدم مع الإنتاج)
const rehearsal = process.env.CLOTEX_AUDIT_REHEARSAL === '1';
const hostOk = ['127.0.0.1', 'localhost'].includes(url.hostname);
const portOk = rehearsal ? url.port === '55483' : url.port === '5433';
if (!hostOk || !portOk) fail(`الاتصال مرفوض: يجب أن يكون عبر النفق المحلي 127.0.0.1:${rehearsal ? '55483 (تجربة)' : '5433'}`);
if (decodeURIComponent(url.username) !== RO_USER) fail(`المستخدم مرفوض: يجب أن يكون ${RO_USER} (دور القراءة فقط)`);

const client = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 15000, statement_timeout: 120000 });
await client.connect();
try {
  await client.query('SET default_transaction_read_only = on');
  await client.query('BEGIN READ ONLY');
  const ro = (await client.query('SHOW transaction_read_only')).rows[0].transaction_read_only;
  if (ro !== 'on') fail('المعاملة ليست READ ONLY');

  const role = (await client.query(`SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname = current_user`)).rows[0];
  if (!role || role.rolsuper || role.rolcreatedb || role.rolcreaterole || role.rolbypassrls) fail('الدور يملك صلاحيات زائدة (superuser/createdb/createrole/bypassrls)');
  for (const t of AUDITED_TABLES) {
    for (const p of WRITE_PRIVS) {
      const has = (await client.query('SELECT has_table_privilege(current_user, $1::regclass, $2) AS ok', [t, p])).rows[0].ok;
      if (has) fail(`الدور يملك صلاحية ${p} على ${t} — يجب أن يكون SELECT فقط`);
    }
    const sel = (await client.query('SELECT has_table_privilege(current_user, $1::regclass, $2) AS ok', [t, 'SELECT'])).rows[0].ok;
    if (!sel) fail(`الدور لا يملك SELECT على ${t}`);
  }
  // اختبار فعلي أن الكتابة مرفوضة
  await client.query('SAVEPOINT write_probe');
  let blocked = false;
  try { await client.query('CREATE TEMP TABLE _write_probe(x int)'); } catch (e) { blocked = (e as { code?: string }).code === '25006'; }
  await client.query('ROLLBACK TO SAVEPOINT write_probe');
  if (!blocked) fail('اختبار الكتابة لم يُرفض بـ read-only — توقف');
  console.log('✓ اتصال قراءة فقط مؤكد: READ ONLY + دور بلا صلاحيات كتابة + رفض الكتابة فعلياً');

  if (process.argv.includes('--list-companies')) {
    const c = await client.query('SELECT id, name FROM companies ORDER BY name');
    for (const r of c.rows) console.log(`${r.id}  ${r.name}`);
    process.exit(0);
  }
  const companyId = arg('--company');
  if (!companyId) fail('حدّد --company <uuid> (استعمل --list-companies)');

  const files: UploadedAuditFile[] = [];
  const fileArgs = args('--file');
  if (fileArgs.length) {
    const { parseStockWorkbook, pickDefaultSheet } = await import('../src/lib/stockExcelImport.ts');
    for (const f of fileArgs) {
      const preview = await parseStockWorkbook(new File([fs.readFileSync(f)], path.basename(f)));
      const sheet = pickDefaultSheet(preview);
      files.push({
        fileName: path.basename(f),
        rows: sheet.rows.map((r, i) => ({ seq: i + 1, itemName: r.itemName, itemCode: r.itemCode, colorName: r.colorName, colorNameTr: r.colorNameTr,
          colorCode: r.colorCode, lotNo: r.lotNo, quantity: r.quantity, unit: r.unit, barcode: r.barcode })),
      });
    }
  }

  const report = await runImportAudit(companyId, { batchIds: args('--batch'), files }, client as never);
  await client.query('ROLLBACK');

  const outDir = arg('--out') ?? path.join(os.homedir(), 'clotex-audit-reports');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonPath = path.join(outDir, `import-audit-${stamp}.json`);
  fs.writeFileSync(jsonPath, JSON.stringify(report));
  const XLSX = await import('xlsx');
  const xlsxPath = path.join(outDir, `import-audit-${stamp}.xlsx`);
  XLSX.writeFile(buildAuditWorkbook(XLSX as never, report as never) as never, xlsxPath);

  const s = report.summary;
  console.log(JSON.stringify({ summary: s, batches: report.batches.length, mergedItems: report.mergedItems.length, mergedColors: report.mergedColors.length,
    conflictsInInventory: report.conflictingClassifications.length, duplicateItems: report.duplicateItems.length,
    batchesNeedingUpload: report.coverage.filter((c) => c.needsUpload).length }, null, 2));
  console.log(`✓ التقرير: ${xlsxPath}`);
} finally {
  await client.end().catch(() => undefined);
}
