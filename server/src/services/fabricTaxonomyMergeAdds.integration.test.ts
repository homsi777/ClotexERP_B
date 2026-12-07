import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('item merge: missing colors are added under the target, matching ones are reused (no duplicate definitions/variants)', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'mrg_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { mergeDefinitions } = await import('./fabricTaxonomyService.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'M1','m')", [co]);
    const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W','w') RETURNING id", [co]))[0].id;
    const item = async (code: string, name: string) => (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,$2,$2,$3) RETURNING id", [co, code, name]))[0].id as string;
    const color = async (n: string, c: string) => (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,$2,$3) RETURNING id", [co, n, c]))[0].id as string;
    const variant = async (it: string, cl: string, code: string) => (await q("INSERT INTO fabric_item_variants(company_id,item_id,color_id,variant_code) VALUES ($1,$2,$3,$4) RETURNING id", [co, it, cl, code]))[0].id as string;
    const src = await item('S1', 'RENKLI SLUP S-26'), tgt = await item('T1', 'RENKLI SLUP');
    const x = await color('اسود', 'V1'), y = await color('احمر', 'V2');
    const vTx = await variant(tgt, x, 'T1-V1');
    await variant(src, x, 'S1-V1'); await variant(src, y, 'S1-V2');
    const roll = (bc: string, it: string, cl: string) => db.query(`INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m,status) VALUES ($1,$2,$3,$4,$5,5,'AVAILABLE')`, [co, bc, it, cl, wh]);
    await roll('T-X', tgt, x); await roll('S-X', src, x); await roll('S-Y', src, y);
    const colorsBefore = (await q('SELECT count(*)::int n FROM fabric_colors'))[0].n;

    const res = await mergeDefinitions(db as never, { companyId: co, userId: null, entity: 'item', sourceId: src, targetId: tgt, reason: 'دمج', requestKey: 'mrg-000001' });
    assert.equal(res.summary.movedRolls, 2);
    assert.equal((await q('SELECT count(*)::int n FROM fabric_colors'))[0].n, colorsBefore, 'no duplicate color definitions');
    const tv = await q('SELECT color_id, count(*)::int n FROM fabric_item_variants WHERE item_id=$1 GROUP BY 1', [tgt]);
    assert.equal(tv.length, 2, 'target now has both colors (the missing one was added)');
    assert.ok(tv.every((r: { n: number }) => r.n === 1), 'matching color reused its variant, no duplicates');
    const sx = (await q("SELECT variant_id FROM fabric_rolls WHERE barcode='S-X'"))[0].variant_id;
    assert.equal(sx, vTx, 'matching color rolls point to the existing target variant');
    assert.equal((await q('SELECT count(*)::int n FROM fabric_rolls WHERE item_id=$1', [tgt]))[0].n, 3);
    assert.equal((await q('SELECT is_active FROM fabric_items WHERE id=$1', [src]))[0].is_active, false);
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
