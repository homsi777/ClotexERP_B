import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** مخزون الكارتيلات وسجلها: عمود الكود يعرض كود الخامة لا اسمها. */
test('cartela stock/log code column shows material code, never a copy of the name', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'cd_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    const co = randomUUID(), fi = randomUUID();
    await db.query("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await db.query("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'W-27-1902','SIMLI SANEL')", [fi, co]);
    // مرتبطة بخامة: الكود = كود الخامة
    await db.query("INSERT INTO cartela_labels(company_id,title,art_code,serial_no,fabric_item_id) VALUES ($1,'SIMLI SANEL','SIMLI SANEL','0001',$2)", [co, fi]);
    // غير مرتبطة وart_code نسخة من الاسم: لا يُعرض الاسم ككود
    await db.query("INSERT INTO cartela_labels(company_id,title,art_code,serial_no) VALUES ($1,'DENIM X','DENIM X','0002')", [co]);
    // غير مرتبطة بكود حقيقي: يبقى
    await db.query("INSERT INTO cartela_labels(company_id,title,art_code,serial_no) VALUES ($1,'KETEN','K-77','0003')", [co]);
    const { listStock } = await import('./cartelaCustodyService.js');
    const rows = await listStock(db as never, co);
    const by = (t: string) => rows.find((r) => r.title === t)!;
    assert.equal(by('SIMLI SANEL').artCode, 'W-27-1902');
    assert.equal(by('DENIM X').artCode, '');
    assert.equal(by('KETEN').artCode, 'K-77');
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
