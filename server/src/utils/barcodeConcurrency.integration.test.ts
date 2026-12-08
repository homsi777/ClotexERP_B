import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';

test('تزامن توليد الباركود: معاملتان مفتوحتان معاً لا تأخذان الرقم نفسه', { skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1' }, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const schema = 'bc_' + randomUUID().replaceAll('-', '');
  const mk = async () => { const c = new pg.Client({ connectionString: url.href }); await c.connect(); await c.query(`SET search_path TO ${schema},public`); return c; };
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.query(`CREATE TABLE ${schema}.fabric_rolls (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, barcode text NOT NULL, status text NOT NULL DEFAULT 'AVAILABLE', length_m numeric, UNIQUE(company_id, barcode))`);
  const a = await mk(); const b = await mk();
  try {
    const { generateBarcode } = await import('./rollHelpers.js');
    const co = randomUUID();
    await a.query('BEGIN'); await b.query('BEGIN');
    const ba = await generateBarcode(a as never, co);
    const bb = await generateBarcode(b as never, co);   // A ما زالت مفتوحة (غير محفوظة)
    assert.notEqual(ba, bb, 'الجهازان لا يأخذان الباركود نفسه');
    await a.query('INSERT INTO fabric_rolls(company_id,barcode,length_m) VALUES ($1,$2,10)', [co, ba]);
    await b.query('INSERT INTO fabric_rolls(company_id,barcode,length_m) VALUES ($1,$2,10)', [co, bb]);
    await a.query('COMMIT'); await b.query('COMMIT');
    assert.equal((await admin.query(`SELECT count(*)::int n FROM ${schema}.fabric_rolls`)).rows[0].n, 2);
  } finally {
    await a.query('ROLLBACK').catch(() => undefined); await b.query('ROLLBACK').catch(() => undefined);
    await a.end(); await b.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
