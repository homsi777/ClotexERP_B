import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('taxonomy relink: preserves identity/qty, idempotent, company-scoped, safe undo', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'tax_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { applyRelink, previewRelink, undoOperation, editDefinition, mergeDefinitions } = await import('./fabricTaxonomyService.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID(), co2 = randomUUID(), wh = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'T1','a'),($2,'T2','b')", [co, co2]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W','w')", [wh, co]);
    const item = async (c: string, code: string, name: string) => (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,$2,$2,$3) RETURNING id", [c, code, name]))[0].id as string;
    const color = async (c: string, n: string) => (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,$2,'V1') RETURNING id", [c, n]))[0].id as string;
    const iA = await item(co, '1300', 'A'), iB = await item(co, '261300', 'B'), iX = await item(co2, '9', 'X');
    const cA = await color(co, 'اسود'), cB = await color(co, 'اسود'), cX = await color(co2, 'x');
    const mk = async (bc: string) => (await q(`INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m,unit_cost,currency_code,status,entry_basis) VALUES ($1,$2,$3,$4,$5,50,3,'USD','AVAILABLE','LENGTH') RETURNING id`, [co, bc, iA, cA, wh]))[0].id as string;
    const r1 = await mk('B1'), r2 = await mk('B2');
    const snap = async () => q('SELECT id,barcode,length_m,unit_cost,status,warehouse_id,entry_basis FROM fabric_rolls ORDER BY barcode');
    const before = await snap();

    const pv = await previewRelink(db as never, { companyId: co, rollIds: [r1, r2], targetItemId: iB, targetColorId: cB });
    assert.equal(pv.rolls, 2); assert.equal(pv.meters, 100);

    const input = { companyId: co, userId: null, rollIds: [r1, r2], targetItemId: iB, targetColorId: cB, reason: 'test', requestKey: 'k1' };
    const res = await applyRelink(db as never, input);
    assert.equal(res.duplicate, false);
    assert.deepEqual(await snap(), before, 'identity/qty/cost/status unchanged');
    const now = await q('SELECT item_id,color_id,variant_id FROM fabric_rolls WHERE id=$1', [r1]);
    assert.equal(now[0].item_id, iB); assert.equal(now[0].color_id, cB); assert.ok(now[0].variant_id);
    assert.equal((await applyRelink(db as never, input)).duplicate, true, 'idempotent');
    assert.equal((await q('SELECT count(*)::int n FROM taxonomy_operations'))[0].n, 1);

    await assert.rejects(applyRelink(db as never, { ...input, requestKey: 'k2', targetItemId: iX, targetColorId: cX }), /غير موجود/);
    await assert.rejects(applyRelink(db as never, { ...input, requestKey: 'k3', reason: '' }), /سبب/);

    // تراجع مرفوض إن تغيّر ربط توب
    await q('UPDATE fabric_rolls SET item_id=$1 WHERE id=$2', [iA, r2]);
    await assert.rejects(undoOperation(db as never, co, res.operationId, null), /لا يمكن التراجع/);
    await q('UPDATE fabric_rolls SET item_id=$1 WHERE id=$2', [iB, r2]);
    await assert.rejects(undoOperation(db as never, co2, res.operationId, null), /غير موجودة/);
    await undoOperation(db as never, co, res.operationId, null);
    const back = await q('SELECT item_id,color_id FROM fabric_rolls WHERE id=$1', [r1]);
    assert.equal(back[0].item_id, iA); assert.equal(back[0].color_id, cA);
    assert.deepEqual(await snap(), before);

    // ── تعديل/دمج التعريفات + التراجع عنها
    const ed = await editDefinition(db as never, { companyId: co, userId: null, entity: 'item', id: iA, patch: { name: 'A2' }, reason: 'r', requestKey: 'e1' });
    assert.equal((await q('SELECT name FROM fabric_items WHERE id=$1', [iA]))[0].name, 'A2');
    await assert.rejects(editDefinition(db as never, { companyId: co, userId: null, entity: 'item', id: iA, patch: { name: 'B', supplier_code: '261300' }, reason: 'r', requestKey: 'e2' }), /مطابق/);
    await undoOperation(db as never, co, ed.operationId, null);
    assert.equal((await q('SELECT name FROM fabric_items WHERE id=$1', [iA]))[0].name, 'A');

    const mg = await mergeDefinitions(db as never, { companyId: co, userId: null, entity: 'item', sourceId: iA, targetId: iB, reason: 'دمج', requestKey: 'm1' });
    assert.equal(mg.summary.movedRolls, 2); assert.equal(mg.summary.deactivatedSource, true);
    assert.equal((await q('SELECT is_active FROM fabric_items WHERE id=$1', [iA]))[0].is_active, false);
    assert.deepEqual(await snap(), before, 'merge keeps identity/qty');
    assert.equal((await mergeDefinitions(db as never, { companyId: co, userId: null, entity: 'item', sourceId: iA, targetId: iB, reason: 'دمج', requestKey: 'm1' })).duplicate, true);
    await undoOperation(db as never, co, mg.operationId, null);
    assert.equal((await q('SELECT is_active FROM fabric_items WHERE id=$1', [iA]))[0].is_active, true);
    assert.equal((await q('SELECT count(*)::int n FROM fabric_rolls WHERE item_id=$1', [iA]))[0].n, 2);
    await assert.rejects(mergeDefinitions(db as never, { companyId: co2, userId: null, entity: 'item', sourceId: iA, targetId: iB, reason: 'x', requestKey: 'm2' }), /غير موجود/);
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
