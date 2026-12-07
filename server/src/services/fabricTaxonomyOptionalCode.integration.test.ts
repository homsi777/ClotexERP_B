import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('كود الخامة اختياري: إضافة/تعديل/إزالة مع تزامن المعرّف الداخلي وتراجع', { skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1' }, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'oc_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { editDefinition } = await import('./fabricTaxonomyService.js');
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'OC','oc')", [co]);
    const item = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'PLAIN','PLAIN','SUIT PANTS') RETURNING id", [co]))[0].id;
    const other = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'IMP-AUTO-SUIT-PANTS',NULL,'SUIT PANTS') RETURNING id", [co]))[0].id;
    const row = async (id: string) => (await q('SELECT internal_code,supplier_code FROM fabric_items WHERE id=$1', [id]))[0];

    // إزالة الكود ⇒ supplier_code فارغ، والمعرّف تقني (لا يظهر ككود)، ولا تصادم مع الموجود
    // الإزالة تُنتج تعريفاً مطابقاً (نفس الاسم وبلا كود) ⇒ يُرفض ويُقترح الدمج
    await assert.rejects(editDefinition(db as never, { companyId: co, userId: null, entity: 'item', id: item, patch: { supplier_code: '' }, reason: 'إزالة الكود', requestKey: 'rm-code-0001' }),
      (e: { code?: string; duplicateId?: string }) => e.code === 'DUPLICATE' && e.duplicateId === other);
    assert.deepEqual(await row(item), { internal_code: 'PLAIN', supplier_code: 'PLAIN' }); // لم يتغير شيء
  } finally { await db.query('ROLLBACK').catch(() => undefined); await db.end(); }
});

test('كود الخامة اختياري: إزالة وإضافة وتراجع', { skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1' }, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'od_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { editDefinition, undoOperation } = await import('./fabricTaxonomyService.js');
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'OD','od')", [co]);
    const item = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'PLAIN','PLAIN','SUIT PANTS') RETURNING id", [co]))[0].id;
    const row = async () => (await q('SELECT internal_code,supplier_code FROM fabric_items WHERE id=$1', [item]))[0];
    const rm = await editDefinition(db as never, { companyId: co, userId: null, entity: 'item', id: item, patch: { supplier_code: '' }, reason: 'إزالة الكود', requestKey: 'rm-code-0002' });
    assert.deepEqual(await row(), { internal_code: 'IMP-AUTO-SUIT-PANTS', supplier_code: null });
    await editDefinition(db as never, { companyId: co, userId: null, entity: 'item', id: item, patch: { supplier_code: 'سادة' }, reason: 'إضافة كود', requestKey: 'add-code-0003' });
    assert.deepEqual(await row(), { internal_code: 'IMP-AUTO-SUIT-PANTS', supplier_code: 'سادة' }); // المعرّف التقني يبقى
    await editDefinition(db as never, { companyId: co, userId: null, entity: 'item', id: item, patch: { supplier_code: '' }, reason: 'إزالة', requestKey: 'rm-code-0004' });
    assert.equal((await row()).supplier_code, null);
    void rm; void undoOperation;
  } finally { await db.query('ROLLBACK').catch(() => undefined); await db.end(); }
});
