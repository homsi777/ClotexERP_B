import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('باركود التوب الملغى لا يُعاد استعماله أبداً (فعّالاً كان أو ملغى)', { skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1' }, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'bc_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { claimBarcodeIfFree, generateBarcode } = await import('./rollHelpers.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'BC','b')", [co]);
    const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W','w') RETURNING id", [co]))[0].id;
    const item = (await q("INSERT INTO fabric_items(company_id,internal_code,name) VALUES ($1,'I','i') RETURNING id", [co]))[0].id;
    const roll = async (bc: string, len: number, st: string) => (await q(
      "INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,status) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [co, bc, item, wh, len, st]))[0].id as string;
    await roll('0001387', 50, 'AVAILABLE');
    const dead = await roll('0001388', 0, 'INACTIVE');   // ملغى
    // سياسة المنع: باركود الملغى محجوز دائماً ولا يُعاد منحه، والتوليد التسلسلي يتخطاه
    assert.equal(await generateBarcode(db as never, co), '0001389');
    assert.equal((await q('SELECT barcode FROM fabric_rolls WHERE id=$1', [dead]))[0].barcode, '0001388', 'الباركود يبقى على التوب الملغى');
    assert.equal(await claimBarcodeIfFree(db as never, co, '0001388'), false, 'الملغى غير قابل لإعادة الاستخدام');
    assert.equal(await claimBarcodeIfFree(db as never, co, '0001387'), false);
    assert.equal(await claimBarcodeIfFree(db as never, co, '0001399'), true, 'باركود غير مستعمل متاح');
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
