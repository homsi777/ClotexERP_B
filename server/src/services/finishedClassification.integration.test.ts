import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('finished classification: stage-only, rolls untouched, other company untouched, idempotent, undoable', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'fc_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { applyFinishedClassification, previewFinishedClassification } = await import('./fabricStageReclassService.js');
    const { undoOperation } = await import('./fabricTaxonomyService.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID(), co2 = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'F1','a'),($2,'F2','b')", [co, co2]);
    const wf = (await q("INSERT INTO warehouses(company_id,code,name,fabric_stage) VALUES ($1,'WF','جاهز','FINISHED') RETURNING id", [co]))[0].id;
    const wr = (await q("INSERT INTO warehouses(company_id,code,name,fabric_stage) VALUES ($1,'WR','خام','RAW') RETURNING id", [co]))[0].id;
    const wf2 = (await q("INSERT INTO warehouses(company_id,code,name,fabric_stage) VALUES ($1,'WF2','جاهز2','FINISHED') RETURNING id", [co2]))[0].id;
    const root = (await q("INSERT INTO fabric_categories(company_id,name,code) VALUES ($1,'ROOT','R') RETURNING id", [co]))[0].id;
    const leaf = (await q("INSERT INTO fabric_categories(company_id,name,code,parent_id) VALUES ($1,'LEAF','L',$2) RETURNING id", [co, root]))[0].id;
    const item = async (c: string, code: string, st: string | null, cat: string | null = null) => (await q(
      "INSERT INTO fabric_items(company_id,internal_code,supplier_code,name,fabric_stage,category_id) VALUES ($1,$2,$2,$3,$4,$5) RETURNING id", [c, code, 'N' + code, st, cat]))[0].id as string;
    const roll = async (c: string, bc: string, it: string, wh: string) => q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,unit_cost,currency_code,status) VALUES ($1,$2,$3,$4,10,2,'USD','AVAILABLE')", [c, bc, it, wh]);
    const a = await item(co, '1', null, leaf), b = await item(co, '2', null), r = await item(co, '3', 'RAW'), m = await item(co, '4', null), e = await item(co, '5', null), o = await item(co2, '6', null);
    await roll(co, 'A1', a, wf); await roll(co, 'B1', b, wf); await roll(co, 'R1', r, wr); await roll(co, 'M1', m, wf); await roll(co, 'M2', m, wr); await roll(co2, 'O1', o, wf2);
    const snap = async () => q('SELECT barcode,item_id,color_id,variant_id,length_m,unit_cost,status,warehouse_id FROM fabric_rolls ORDER BY barcode');
    const before = await snap();
    const pv = await previewFinishedClassification(db, co);
    assert.deepEqual(pv.items.map((x) => x.id).sort(), [a, b].sort(), 'only finished-only unclassified items (mixed/empty/raw excluded)');
    const res = await applyFinishedClassification(db as never, { companyId: co, userId: null, reason: 'اعتماد المالك', requestKey: 'fin-000001' });
    assert.equal(res.summary!.items, 2); assert.equal(res.summary!.failed.length, 0);
    const st = async (id: string) => (await q('SELECT fabric_stage FROM fabric_items WHERE id=$1', [id]))[0].fabric_stage;
    assert.deepEqual([await st(a), await st(b), await st(r), await st(m), await st(e), await st(o)], ['FINISHED', 'FINISHED', 'RAW', null, null, null]);
    assert.deepEqual(await snap(), before, 'rolls untouched');
    const cs = await q('SELECT name, fabric_stage FROM fabric_categories WHERE company_id=$1 ORDER BY name', [co]);
    assert.deepEqual(cs.map((x) => x.fabric_stage), ['FINISHED', 'FINISHED'], 'category chain above finished items');
    assert.equal((await applyFinishedClassification(db as never, { companyId: co, userId: null, reason: 'اعتماد المالك', requestKey: 'fin-000001' })).duplicate, true);
    for (const opId of res.summary!.operations as string[]) await undoOperation(db as never, co, opId, null);
    assert.deepEqual([await st(a), await st(b)], [null, null]);
    assert.deepEqual((await q('SELECT fabric_stage FROM fabric_categories WHERE company_id=$1', [co])).map((x) => x.fabric_stage), [null, null]);
    assert.deepEqual(await snap(), before);
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
