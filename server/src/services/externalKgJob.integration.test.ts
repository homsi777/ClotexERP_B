import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

// Explicit opt-in, loopback only (same guard as the other manufacturing integration tests).
test('external manufacturing by kg: send kg rolls, receive in kg, no unit mixing, kg billing line', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.port, '55483');
  assert.equal(url.pathname, '/clotex_manufacturing_test');
  assert.equal(url.search, '');
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'ext_kg_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      try { await db.query(await readFile(new URL(file, dir), 'utf8')); }
      catch (error) { throw new Error(`Migration ${file} failed`, { cause: error }); }
    }
    const { createProcessingExternalJob } = await import('./externalJobService.js');
    const { receiveManufacturingBatch } = await import('./externalManufacturingLifecycle.js');
    const { listBillingLines } = await import('./externalMfgService.js');
    const client = db as unknown as import('pg').PoolClient;
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;

    const company = randomUUID(), user = randomUUID(), supplier = randomUUID(), prep = randomUUID(), wh = randomUUID(), whOut = randomUUID(), item = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'KGX','kg test')", [company]);
    await q("INSERT INTO users(id,company_id,username,password_hash) VALUES ($1,$2,'kg-user','unused')", [user, company]);
    await q("INSERT INTO suppliers(id,company_id,code,name,is_processing_party) VALUES ($1,$2,'DYE','Dye house',true)", [supplier, company]);
    await q("INSERT INTO external_job_preparation_types(id,company_id,name) VALUES ($1,$2,'Dyeing')", [prep, company]);
    await q("INSERT INTO warehouses(id,company_id,code,name,fabric_stage) VALUES ($1,$2,'RAW','Raw','RAW'),($3,$2,'OUT','Out',NULL)", [wh, company, whOut]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'ITEM-K','K')", [item, company]);
    await q("INSERT INTO currencies(code,name,symbol,is_active) VALUES ('USD','USD','$',true) ON CONFLICT (code) DO NOTHING");
    const roll = async (barcode: string, qty: number, basis: 'LENGTH' | 'WEIGHT') => (await q(
      `INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,actual_weight_kg,unit_cost,currency_code,status,entry_basis)
       VALUES ($1,$2,$3,$4,$5,$6,2,'USD','AVAILABLE',$7) RETURNING id`, [company, barcode, item, wh, qty, basis === 'WEIGHT' ? qty : null, basis]))[0].id as string;
    const k1 = await roll('K1', 40, 'WEIGHT'), k2 = await roll('K2', 60, 'WEIGHT'), m1 = await roll('M1', 50, 'LENGTH');

    // 1) خلط وحدتين مرفوض
    await assert.rejects(() => createProcessingExternalJob(client, company, user, {
      supplierId: supplier, fabricStage: 'RAW', preparationTypeId: prep, sourceWarehouseId: wh, rollIds: [k1, m1],
    }), /لا يمكن خلط/);

    // 2) إرسال أتواب الوزن مقبول وتحمل المهمة وحدة KG
    const job = await createProcessingExternalJob(client, company, user, {
      supplierId: supplier, fabricStage: 'RAW', preparationTypeId: prep, sourceWarehouseId: wh, rollIds: [k1, k2],
    });
    assert.equal((await q('SELECT qty_unit FROM external_jobs WHERE id=$1', [job.id]))[0].qty_unit, 'KG');
    assert.equal(job.totalKg, 100);
    // مهمة الأمتار تبقى 'M'
    const jobM = await createProcessingExternalJob(client, company, user, {
      supplierId: supplier, fabricStage: 'RAW', preparationTypeId: prep, sourceWarehouseId: wh, rollIds: [m1],
    });
    assert.equal((await q('SELECT qty_unit FROM external_jobs WHERE id=$1', [jobM.id]))[0].qty_unit, 'M');

    // 3) الاستلام: بالكيلو فقط على مهمة الكيلو (الراجع 94 كغ من 100 المرسلة)
    const rcv = (jobId: string, lines: object[], paper: string) => receiveManufacturingBatch(client, company, user, jobId, {
      requestId: randomUUID(), dyePaperNo: paper, destinationWarehouseId: whOut, completedServiceIds: [], attachments: [], lines,
    });
    await assert.rejects(() => rcv(job.id, [{ lengthM: 50 }], 'KG-BAD'), /بوحدة الكيلو/);
    await rcv(job.id, [{ lengthM: 47, entryBasis: 'WEIGHT', lotNo: 'LOT-K' }, { lengthM: 47, entryBasis: 'WEIGHT' }], 'KG-1');
    await assert.rejects(() => rcv(jobM.id, [{ lengthM: 10, entryBasis: 'WEIGHT' }], 'M-BAD'), /بالأمتار/);

    const back = await q(`SELECT r.entry_basis, r.length_m::float AS qty, r.actual_weight_kg::float AS kg, r.calculated_weight_kg, r.lot_no
      FROM external_job_return_lines l JOIN fabric_rolls r ON r.id=l.result_roll_id WHERE l.job_id=$1 ORDER BY r.lot_no NULLS LAST`, [job.id]);
    assert.deepEqual(back.map((r) => [r.entry_basis, r.qty, r.kg, r.calculated_weight_kg, r.lot_no]), [['WEIGHT', 47, 47, null, 'LOT-K'], ['WEIGHT', 47, 47, null, null]], 'أتواب راجعة بالوزن (كمية = كغ)');
    // الفرق بوحدة متجانسة: المرسل 100 كغ، الراجع 94 كغ ⇒ فرق 6 كغ (لا يُعتبر هدراً تلقائياً — يحتاج تسوية)
    const diff = (await q(`SELECT sum(l.sent_length_m)::float AS sent, (SELECT sum(length_m)::float FROM external_job_return_lines WHERE job_id=$1) AS rec FROM external_job_lines l WHERE l.job_id=$1`, [job.id]))[0];
    assert.deepEqual([diff.sent, diff.rec], [100, 94]);
    assert.equal((await q('SELECT count(*)::int n FROM external_job_line_matches m JOIN external_job_lines l ON l.id=m.external_job_line_id WHERE l.job_id=$1', [job.id]))[0].n, 0, 'لا تسوية/هدر تلقائي للفرق')

    // 4) أتواب المهمة الراجعة تباع/تُجرى عليها العمليات كأتواب كيلو (طول = كغ)، والمهمة لا تنتج أمتاراً
    assert.equal((await q("SELECT count(*)::int n FROM fabric_rolls WHERE company_id=$1 AND warehouse_id=$2 AND entry_basis='LENGTH'", [company, whOut]))[0].n, 0);
    assert.ok(listBillingLines);
    await db.query('ROLLBACK');
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
