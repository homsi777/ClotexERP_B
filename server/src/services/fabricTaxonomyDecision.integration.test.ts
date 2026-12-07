import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('conflict decision: one choice relinks the whole group, previews, preserves identity, undoable, company-scoped', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'dec_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { listConflictGroups, previewDecision, applyDecision } = await import('./fabricTaxonomyDecisionService.js');
    const { undoOperation } = await import('./fabricTaxonomyService.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID(), co2 = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'D1','a'),($2,'D2','b')", [co, co2]);
    const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W','w') RETURNING id", [co]))[0].id;
    const item = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'1001','1001','COMO') RETURNING id", [co]))[0].id;
    const v1 = (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,'اسود','V1') RETURNING id", [co]))[0].id;
    const v4 = (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,'اسود','V4') RETURNING id", [co]))[0].id;
    await db.query("SELECT set_config('app.taxonomy_bulk','on',true)"); // بيانات قديمة متعارضة للاختبار
    const mk = async (bc: string, c: string) => q(`INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m,unit_cost,currency_code,status) VALUES ($1,$2,$3,$4,$5,10,2,'USD','AVAILABLE')`, [co, bc, item, c, wh]);
    await mk('A1', v1); await mk('A2', v4); await mk('A3', v4);
    const snap = async () => q('SELECT barcode,length_m,unit_cost,status,warehouse_id FROM fabric_rolls ORDER BY barcode');
    const before = await snap();

    const groups = await listConflictGroups(co, db);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].kind, 'COLOR_MULTI_CODES');
    assert.equal(groups[0].totalRolls, 3);
    assert.equal((await listConflictGroups(co2, db)).length, 0, 'other company sees nothing');

    const g = groups[0], ids = g.options.map((o) => o.colorId);
    const pv = await previewDecision(db, { companyId: co, itemId: item, colorIds: ids, target: { colorId: v1 } });
    assert.equal(pv.rolls, 2); assert.equal(pv.conflict, null);
    await assert.rejects(previewDecision(db, { companyId: co, itemId: item, colorIds: ids, target: { colorId: randomUUID() } }), /ضمن المجموعة/);

    const res = await applyDecision(db, { companyId: co, userId: null, itemId: item, colorIds: ids, target: { colorId: v1 }, reason: 'قرار', requestKey: 'dec-0001' });
    assert.equal(res.summary.rolls, 2);
    assert.equal((await q('SELECT count(*)::int n FROM fabric_rolls WHERE color_id=$1', [v1]))[0].n, 3);
    assert.deepEqual(await snap(), before);
    assert.equal((await listConflictGroups(co, db)).length, 0, 'conflict resolved');
    assert.equal((await applyDecision(db, { companyId: co, userId: null, itemId: item, colorIds: ids, target: { colorId: v1 }, reason: 'قرار', requestKey: 'dec-0001' })).duplicate, true);

    // قرار بكود جديد (V9) ينشئ اللون ويوحّد
    await undoOperation(db as never, co, res.operationId, null);
    assert.equal((await listConflictGroups(co, db)).length, 1, 'undo restores the conflict');
    const r2 = await applyDecision(db, { companyId: co, userId: null, itemId: item, colorIds: ids, target: { name: 'اسود', code: 'V9' }, reason: 'كود جديد', requestKey: 'dec-0002' });
    assert.equal(r2.summary.rolls, 3);
    assert.equal((await q("SELECT count(*)::int n FROM fabric_colors WHERE color_code='V9'"))[0].n, 1);
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
