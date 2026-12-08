import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('branch pricing currency: EGP branch accepts EGP only; branch without default is unrestricted', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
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
    const { assertBranchPricingCurrency } = await import('./externalMfgService.js');
    const c = db as unknown as import('pg').PoolClient;
    const eg = randomUUID(), tr = randomUUID();
    await db.query("INSERT INTO companies(id,code,name,default_currency_code) VALUES ($1,'EG','مصر','EGP'),($2,'TR','تركيا',NULL)", [eg, tr]);
    await assertBranchPricingCurrency(c, eg, 'EGP');
    await db.query('SAVEPOINT s');
    await assert.rejects(assertBranchPricingCurrency(c, eg, 'USD'), /EGP فقط/);
    await db.query('ROLLBACK TO SAVEPOINT s');
    await assertBranchPricingCurrency(c, tr, 'USD');
    await assertBranchPricingCurrency(c, tr, 'TRY');
    await db.query('ROLLBACK');
  } finally { await db.query('ROLLBACK').catch(() => undefined); await db.end(); }
});
