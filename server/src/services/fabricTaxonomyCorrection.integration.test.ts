import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('bulk correction: HIGH-confidence only, identity/qty preserved, idempotent, undo, other company untouched', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'cor_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { planCorrection, applyCorrection } = await import('./fabricTaxonomyCorrectionService.js');
    const { undoOperation } = await import('./fabricTaxonomyService.js');
    const { runImportAudit } = await import('./fabricImportAuditService.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID(), other = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'C1','a'),($2,'C2','b')", [co, other]);
    const setup = async (company: string, tag: string) => {
      const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W','w') RETURNING id", [company]))[0].id;
      const como = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'1001','1001','COMO') RETURNING id", [company]))[0].id;
      const beige = (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,'بيج','V2') RETURNING id", [company]))[0].id;
      const batch = (await q(`INSERT INTO purchase_import_batches(company_id,file_name,status,source_type,extracted_metadata) VALUES ($1,'f.xlsx','CONFIRMED','STOCK_IMPORT','{"importLayout":"flat_item_color_qty"}') RETURNING id`, [company]))[0].id;
      const mk = async (n: number, name: string, code: string, color: string, ccode: string, qty: number) => {
        const roll = (await q(`INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m,unit_cost,currency_code,status,import_batch_id,lot_no) VALUES ($1,$2,$3,$4,$5,$6,2.5,'USD','AVAILABLE',$7,'L1') RETURNING id`, [company, `${tag}${n}`, como, beige, wh, qty, batch]))[0].id;
        await q(`INSERT INTO purchase_import_rows(company_id,batch_id,row_no,raw_data,normalized_data,status,created_roll_id) VALUES ($1,$2,$3,$4,$4,'IMPORTED',$5)`,
          [company, batch, n, JSON.stringify({ itemName: name, itemCode: code, colorName: color, colorCode: ccode, quantity: qty, unit: 'متر', lotNo: 'L1' }), roll]);
      };
      await mk(1, 'COMO', '1001', 'بيج', 'V2', 60);             // صحيح
      await mk(2, 'POPLIN 50*50', '1001', 'بيج', 'V2', 90);     // خامة خاطئة ← مؤكد
      await mk(3, 'COMO', '1001', 'أسود', 'V5', 40);            // لون خاطئ ← مؤكد
      await mk(4, 'COMO', '1001', 'أخضر', 'G1', 10);            // تعارض مصدر مع 5
      await mk(5, 'COMO', '1001', 'أخضر', 'G2', 11);
      await mk(6, 'COMO', '1001', 'بيج', 'V-2', 12);           // تنسيق فقط
      return { batch };
    };
    await setup(co, 'A');
    await setup(other, 'B');
    const snap = async (c: string) => q(`SELECT barcode,length_m,unit_cost,status,warehouse_id,lot_no,import_batch_id,id FROM fabric_rolls WHERE company_id=$1 ORDER BY barcode`, [c]);
    const beforeA = await snap(co), beforeB = await snap(other);
    const otherAudit = JSON.stringify((await runImportAudit(other, {}, db)).summary);

    const plan = await planCorrection(co, {}, db);
    assert.equal(plan.eligibleRolls, 2);
    const reasons = plan.excluded.map((e) => e.reason).join('|');
    assert.match(reasons, /تعارض في المصدر/);
    assert.match(reasons, /تنسيق/);

    const input = { companyId: co, userId: null, reason: 'تصحيح', requestKey: 'bulk-1' };
    await db.query('SAVEPOINT s');
    const res = await applyCorrection(db as never, input);
    assert.equal(res.operations.length, 2);
    assert.deepEqual(await snap(co), beforeA.map((x) => x), 'barcode/qty/cost/status/lot untouched'); // نفس الصفوف والكميات (معرّفات الربط خارج اللقطة)
    assert.deepEqual(await snap(other), beforeB, 'other company untouched');

    const after = await runImportAudit(co, {}, db);
    assert.equal(after.rows.filter((r) => r.category !== 'MATCH' && r.confidence === 'HIGH' && r.category !== 'FORMAT_ONLY' && r.category !== 'UNDETERMINED' && ![4, 5].includes(r.rowNo)).length, 0);
    assert.equal(JSON.stringify((await runImportAudit(other, {}, db)).summary), otherAudit);

    const again = await applyCorrection(db as never, input);
    assert.ok(again.operations.every((o) => o.duplicate), 'idempotent');
    assert.equal((await q("SELECT count(*)::int n FROM fabric_items WHERE company_id=$1 AND name='POPLIN 50*50'", [co]))[0].n, 1);

    for (const o of res.operations) await undoOperation(db as never, co, o.operationId, null);
    const back = await runImportAudit(co, {}, db);
    assert.equal(back.rows.filter((r) => r.category === 'WRONG_ITEM_NAME').length, 1, 'undo restores the original (wrong) links');
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
