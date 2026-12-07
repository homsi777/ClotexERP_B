import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('classification guard: blocks only NEW conflicting pairs; merge/edit conflicts need a decision', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'grd_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { mergeDefinitions, editDefinition } = await import('./fabricTaxonomyService.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'G1','g')", [co]);
    const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W','w') RETURNING id", [co]))[0].id;
    const item = async (code: string, name: string) => (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,$2,$2,$3) RETURNING id", [co, code, name]))[0].id as string;
    const color = async (n: string, c: string) => (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,$2,$3) RETURNING id", [co, n, c]))[0].id as string;
    const roll = (bc: string, it: string, cl: string) => db.query(`INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m,status) VALUES ($1,$2,$3,$4,$5,5,'AVAILABLE')`, [co, bc, it, cl, wh]);
    const A = await item('1', 'A'), B = await item('2', 'B');
    const blk1 = await color('اسود', 'V1'), blk4 = await color('اسود', 'V4'), red = await color('احمر', 'V1'), blue = await color('ازرق', 'V7');

    await roll('R1', A, blk1);
    await roll('R2', A, blk1); // نفس الارتباط الموجود ← مسموح
    await db.query('SAVEPOINT s1');
    await assert.rejects(roll('R3', A, blk4), /تعارض تصنيف/); // لون بكود ثانٍ
    await db.query('ROLLBACK TO SAVEPOINT s1');
    await db.query('SAVEPOINT s2');
    await assert.rejects(roll('R4', A, red), /تعارض تصنيف/); // كود V1 للون آخر
    await db.query('ROLLBACK TO SAVEPOINT s2');
    await roll('R5', A, blue); // لون جديد بلا تعارض
    await roll('R6', B, blk4); // خامة أخرى: مسموح

    // تحرير ارتباط قديم متعارض (بيانات قديمة) لا يمنع إضافة توب بنفس الارتباط
    await db.query("SELECT set_config('app.taxonomy_bulk','on',true)");
    await roll('LEGACY', A, blk4);
    await db.query("SELECT set_config('app.taxonomy_bulk','off',true)");
    await roll('R7', A, blk4); // الارتباط A/blk4 موجود الآن ← يمر
    await db.query('SAVEPOINT s3');

    // دمج خامة B في A: تعارض (اسود/V4 مع اسود/V1) ← يرفض ويطلب قراراً
    await assert.rejects(mergeDefinitions(db as never, { companyId: co, userId: null, entity: 'item', sourceId: B, targetId: A, reason: 'دمج', requestKey: 'mm-000001' }), /قرارات التعارض/);
    // تعديل كود لون إلى كود يتعارض داخل خامة
    await assert.rejects(editDefinition(db as never, { companyId: co, userId: null, entity: 'color', id: blue, patch: { name_ar: 'اسود' }, reason: 'تعديل', requestKey: 'ee-000001' }), /يتعارض|مطابق/);
    // اكتشاف التعريف المطابق (اقتراح الدمج بدل التكرار)
    const { findItemDuplicate, findColorDuplicate } = await import('../utils/taxonomyDuplicateGuard.js');
    assert.equal((await findItemDuplicate(db as never, co, null, ' a ', '1'))?.id, A);
    assert.equal(await findItemDuplicate(db as never, co, A, 'A', '1'), null, 'excludes itself');
    assert.equal(await findItemDuplicate(db as never, co, null, 'A', ''), null, 'empty code never matches');
    assert.equal((await findColorDuplicate(db as never, co, null, 'اسود', '', 'v1'))?.id, blk1);
    assert.equal(await findColorDuplicate(db as never, co, blk1, 'اسود', '', 'V1'), null);
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
