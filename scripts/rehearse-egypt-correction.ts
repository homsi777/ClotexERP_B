/**
 * بروفة التصحيح على نسخة معزولة محلية (لا كتابة على الإنتاج إطلاقاً).
 *  1) يقرأ من الإنتاج عبر النفق وبدور clotex_audit_ro فقط (READ ONLY): المخزون والاستيراد لكل الشركات.
 *  2) يحمّلها في سكيما مؤقتة داخل قاعدة الاختبار المحلية (127.0.0.1:55483) بعد تطبيق كل الـ migrations.
 *  3) ينفّذ تصحيح مصر المؤكد، يعيد التدقيق، يقارن قبل/بعد، يجرّب التراجع، ويتحقق أن سوريا وتركيا لم تتغير.
 *  4) ينتهي بـ ROLLBACK (لا يبقى شيء في قاعدة الاختبار).
 *
 *   npx tsx scripts/rehearse-egypt-correction.ts --company <egypt-uuid> [--out <dir>]
 * متغيرات: CLOTEX_MANUFACTURING_TEST_DATABASE_URL (محلي 55483)، وسلسلة RO من ~/.clotex-audit-ro.url
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { runImportAudit } from '../server/src/services/fabricImportAuditService.ts';
import { applyCorrection, planCorrection } from '../server/src/services/fabricTaxonomyCorrectionService.ts';
import { undoOperation } from '../server/src/services/fabricTaxonomyService.ts';

const fail = (m: string): never => { console.error(`✗ ${m}`); process.exit(1); };
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const egypt = arg('--company') ?? fail('حدّد --company <uuid شركة مصر>');

const roRaw = process.env.CLOTEX_AUDIT_RO_URL ?? fs.readFileSync(path.join(os.homedir(), '.clotex-audit-ro.url'), 'utf8').trim();
const ro = new URL(roRaw);
if (!['127.0.0.1', 'localhost'].includes(ro.hostname) || ro.port !== (process.env.CLOTEX_AUDIT_REHEARSAL === '1' ? '55483' : '5433') || decodeURIComponent(ro.username) !== 'clotex_audit_ro') fail('اتصال القراءة مرفوض: يجب النفق 127.0.0.1:5433 والمستخدم clotex_audit_ro');
const loc = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? fail('CLOTEX_MANUFACTURING_TEST_DATABASE_URL غير محدد'));
if (loc.hostname !== '127.0.0.1' || loc.port !== '55483') fail('قاعدة الاختبار يجب أن تكون 127.0.0.1:55483');

const src = new pg.Client({ connectionString: ro.href, connectionTimeoutMillis: 15000, statement_timeout: 300000 });
const dst = new pg.Client({ connectionString: loc.href });
await src.connect(); await dst.connect();
try {
  await src.query('SET default_transaction_read_only = on');
  await src.query('BEGIN READ ONLY');
  let blocked = false;
  await src.query('SAVEPOINT p');
  try { await src.query('CREATE TEMP TABLE _w(x int)'); } catch (e) { blocked = (e as { code?: string }).code === '25006'; }
  await src.query('ROLLBACK TO SAVEPOINT p');
  if (!blocked) fail('اختبار الكتابة على المصدر لم يُرفض');

  await dst.query('BEGIN');
  const schema = 'reh_' + Date.now();
  await dst.query(`CREATE SCHEMA ${schema}`);
  await dst.query(`SET LOCAL search_path TO ${schema},public`);
  const dir = new URL('../server/src/db/migrations/', import.meta.url);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await dst.query(fs.readFileSync(new URL(f, dir), 'utf8'));
  await dst.query('SET LOCAL session_replication_role = replica'); // نسخة معزولة: تخطّي FK/triggers أثناء التحميل فقط

  const companies = (await src.query('SELECT id, name FROM companies')).rows;
  for (const c of companies) await dst.query('INSERT INTO companies(id,code,name) VALUES ($1,$2,$3)', [c.id, String(c.id).slice(0, 8), c.name]);
  const copy = async (table: string, order = 'id') => {
    const total = Number((await src.query(`SELECT count(*)::int n FROM ${table}`)).rows[0].n);
    const size = 2000; let done = 0;
    for (let off = 0; off < total; off += size) {
      const rows = (await src.query(`SELECT * FROM ${table} ORDER BY ${order} LIMIT ${size} OFFSET ${off}`)).rows;
      if (!rows.length) break;
      await dst.query(`INSERT INTO ${table} SELECT * FROM json_populate_recordset(null::${table}, $1::json)`, [JSON.stringify(rows)]);
      done += rows.length;
    }
    console.log(`  نُسخ ${table}: ${done}`);
  };
  console.log('نسخ البيانات (قراءة فقط من المصدر):');
  for (const t of ['warehouses', 'fabric_items', 'fabric_colors', 'purchase_import_batches', 'purchase_import_rows', 'fabric_rolls', 'inventory_movements']) await copy(t);
  await src.query('ROLLBACK');
  await dst.query('SET LOCAL session_replication_role = origin');

  const metrics = async (company: string) => (await dst.query(
    `SELECT count(*)::int rolls, COALESCE(sum(length_m),0)::float meters, COALESCE(sum(actual_weight_kg),0)::float kg,
            COALESCE(sum(length_m*COALESCE(unit_cost,0)),0)::float value,
            md5(string_agg(concat_ws('|',id,barcode,length_m,actual_weight_kg,unit_cost,status,warehouse_id,location_id,lot_no,import_batch_id,currency_code), ';' ORDER BY id)) AS fixed_hash,
            md5(string_agg(concat_ws('|',id,item_id,color_id,variant_id), ';' ORDER BY id)) AS link_hash
       FROM fabric_rolls WHERE company_id=$1`, [company])).rows[0];
  const others = companies.filter((c) => c.id !== egypt);
  const before = { egypt: await metrics(egypt), others: Object.fromEntries(await Promise.all(others.map(async (c) => [c.id, await metrics(c.id)]))) };
  const auditBefore = await runImportAudit(egypt, {}, dst as never);
  const planBefore = await planCorrection(egypt, {}, dst as never);
  const itemsBefore = Number((await dst.query('SELECT count(*)::int n FROM fabric_items WHERE company_id=$1', [egypt])).rows[0].n);
  const colorsBefore = Number((await dst.query('SELECT count(*)::int n FROM fabric_colors WHERE company_id=$1', [egypt])).rows[0].n);

  const res = await applyCorrection(dst as never, { companyId: egypt, userId: null, reason: 'بروفة تصحيح مصر (نسخة معزولة)', requestKey: 'rehearsal-egypt-1' });
  const after = { egypt: await metrics(egypt), others: Object.fromEntries(await Promise.all(others.map(async (c) => [c.id, await metrics(c.id)]))) };
  const auditAfter = await runImportAudit(egypt, {}, dst as never);

  const checks: Array<[string, boolean]> = [
    ['باركود/كميات/تكلفة/حالة/مستودع/لوط لم تتغير (مصر)', before.egypt.fixed_hash === after.egypt.fixed_hash],
    ['عدد الأتواب والأمتار والكغ والقيمة ثابتة (مصر)', ['rolls', 'meters', 'kg', 'value'].every((k) => (before.egypt as never)[k] === (after.egypt as never)[k])],
    ['سوريا وتركيا: لا أي تغيير (ربط وبيانات)', others.every((c) => JSON.stringify(before.others[c.id]) === JSON.stringify(after.others[c.id]))],
    ['الأتواب المصحَّحة تغيّر ربطها فقط', before.egypt.link_hash !== after.egypt.link_hash || res.operations.length === 0],
    ['عدد الحالات الخاطئة المؤكدة انخفض', planBefore.eligibleRolls === 0 || auditAfter.rows.filter((r) => r.category !== 'MATCH').length < auditBefore.rows.filter((r) => r.category !== 'MATCH').length],
  ];
  const again = await applyCorrection(dst as never, { companyId: egypt, userId: null, reason: 'بروفة تصحيح مصر (نسخة معزولة)', requestKey: 'rehearsal-egypt-1' });
  checks.push(['إعادة الإرسال idempotent', again.operations.every((o) => o.duplicate)]);
  const itemsAfter = Number((await dst.query('SELECT count(*)::int n FROM fabric_items WHERE company_id=$1', [egypt])).rows[0].n);
  const colorsAfter = Number((await dst.query('SELECT count(*)::int n FROM fabric_colors WHERE company_id=$1', [egypt])).rows[0].n);

  for (const o of [...res.operations].reverse()) await undoOperation(dst as never, egypt, o.operationId, null);
  const undone = await metrics(egypt);
  checks.push(['التراجع يعيد الربط الأصلي كاملاً', undone.link_hash === before.egypt.link_hash && undone.fixed_hash === before.egypt.fixed_hash]);

  const sum = (a: typeof auditBefore) => a.summary;
  const report = {
    createdAt: new Date().toISOString(),
    egypt: { before: before.egypt, after: after.egypt, items: [itemsBefore, itemsAfter], colors: [colorsBefore, colorsAfter] },
    auditBefore: sum(auditBefore), auditAfter: sum(auditAfter),
    plan: { eligibleRolls: planBefore.eligibleRolls, groups: planBefore.groups.length, excluded: planBefore.excluded.length },
    applied: { operations: res.operations.length, rolls: res.operations.reduce((s, o) => s + o.rolls, 0), skipped: res.skipped },
    checks: checks.map(([n, ok]) => ({ name: n, ok })),
  };
  const out = arg('--out') ?? path.join(os.homedir(), 'clotex-audit-reports');
  fs.mkdirSync(out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(out, `rehearsal-egypt-${stamp}.json`), JSON.stringify({ ...report, excluded: planBefore.excluded, groups: planBefore.groups.map((g) => ({ ...g, rollIds: undefined })) }));
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(planBefore.groups.map((g) => ({ الخامة: g.itemName, كود_الخامة: g.itemCode, اللون: g.colorName, كود_اللون: g.colorCode, عدد_الأتواب: g.rollIds.length, أمتار: g.meters, من: g.fromItems.join(' | '), باركودات: g.barcodes.join(' ') }))), 'سيُصحَّح');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(planBefore.excluded.map((e) => ({ باركود: e.barcode, دفعة: e.batchId, صف: e.rowNo, تصنيف: e.category, ثقة: e.confidence, السبب: e.reason }))), 'مستبعد');
  XLSX.writeFile(wb, path.join(out, `rehearsal-egypt-${stamp}.xlsx`));
  console.log(JSON.stringify(report, null, 2));
  const bad = checks.filter(([, ok]) => !ok);
  console.log(bad.length ? `✗ فشل ${bad.length} فحص — يُمنع التنفيذ الحقيقي` : '✓ كل فحوص البروفة نجحت');
  await dst.query('ROLLBACK');
  process.exit(bad.length ? 2 : 0);
} finally {
  await src.end().catch(() => undefined); await dst.end().catch(() => undefined);
}
