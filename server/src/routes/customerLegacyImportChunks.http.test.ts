import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { chunkLegacyRows } from '../../../src/lib/legacyImportChunks.js';

test('legacy statement import over HTTP in chunks: slim rows accepted, chunks 2..n resume without duplicates, opening only once', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'lc_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    let sp = 0;
    const fakeClient = {
      query: (sql: string, params?: unknown[]) => {
        const t = String(sql).trim().toUpperCase();
        if (t === 'BEGIN' || t.startsWith('BEGIN ')) return db.query(`SAVEPOINT sp${++sp}`);
        if (t === 'COMMIT') return db.query(`RELEASE SAVEPOINT sp${sp--}`);
        if (t === 'ROLLBACK') return db.query(`ROLLBACK TO SAVEPOINT sp${sp--}`);
        return db.query(sql, params);
      },
      release: () => undefined, on: () => undefined,
    };
    setPoolOverrideForTests({ connect: async () => fakeClient, query: (sql: string, params?: unknown[]) => db.query(sql, params), on: () => undefined });
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const co = randomUUID(), admin = randomUUID(), cust = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'LC','ل',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [admin, co]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل')", [cust, co]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { ensureCompanyInvoiceGlAccounts } = await import('../services/glCoaService.js');
    await ensureCompanyInvoiceGlAccounts(fakeClient as never, co);
    const { signAuthToken } = await import('../middleware/auth.js');
    const tok = signAuthToken({ sub: admin, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const { buildApp } = await import('../app.js');
    const app = await buildApp();

    const base = { debit: 0, credit: 0, netDebit: 0, netCredit: 0, raw: ['x', 'y'] };
    const rows: Array<Record<string, unknown>> = [{ rowIndex: 1, headerRowIndex: 1, description: 'رصيد لتاريخه', ...base }];
    let idx = 2;
    for (let d = 0; d < 6; d++) {
      rows.push({ rowIndex: idx, headerRowIndex: idx, documentType: 'قيد مالي', documentNo: String(100 + d), documentDate: '2026-02-01', description: 'دفعة ' + 'ن'.repeat(60), ...base, credit: 10 });
      idx += 1;
    }
    for (let d = 0; d < 3; d++) {
      rows.push({ rowIndex: idx, headerRowIndex: idx, documentType: 'فاتورة بيع', documentNo: String(200 + d), documentDate: '2026-02-02', description: 'إذن', ...base, debit: 100 });
      rows.push({ rowIndex: idx + 1, headerRowIndex: idx, description: 'قماش ' + 'ق'.repeat(60), quantity: 10, unitPrice: 10, lineTotal: 100, unit: 'متر', ...base });
      idx += 2;
    }
    const chunks = chunkLegacyRows(rows as never, 700);
    assert.ok(chunks.length >= 3, 'عدة أجزاء: ' + chunks.length);
    assert.equal(chunks.reduce((s, c) => s + c.length, 0), rows.length);

    let invoices = 0, journals = 0, openingTimes = 0, present = 0;
    for (let i = 0; i < chunks.length; i++) {
      const r = await app.inject({
        method: 'POST', url: `/api/customers/${cust}/legacy-statement-import`, headers: { authorization: `Bearer ${tok}` },
        payload: { fileName: 'k.xlsx', currencyCode: 'EGP', completeMissing: i === 0 ? false : true, openingBalanceDebit: 0, openingBalanceCredit: i === 0 ? 500 : 0, rows: chunks[i] } as object,
      });
      assert.equal(r.statusCode, 201, `الجزء ${i + 1}: ` + r.body);
      const d = r.json().data;
      invoices += d.invoicesCreated; journals += d.journalEntriesCreated; if (d.openingBalancePosted) openingTimes++; present += d.alreadyPresent ?? 0;
    }
    assert.deepEqual([invoices, journals, openingTimes, present], [3, 6, 1, 0], 'كل المستندات مرة واحدة والافتتاحي مرة واحدة');
    // إعادة إرسال الجزء الأول بوضع الاستكمال لا تكرر شيئاً
    const again = await app.inject({
      method: 'POST', url: `/api/customers/${cust}/legacy-statement-import`, headers: { authorization: `Bearer ${tok}` },
      payload: { fileName: 'k.xlsx', currencyCode: 'EGP', completeMissing: true, openingBalanceDebit: 0, openingBalanceCredit: 500, rows: chunks[0] } as object,
    });
    assert.equal(again.json().data.invoicesCreated + again.json().data.journalEntriesCreated, 0);
    const { getPartyBalances } = await import('../services/partyBalancesService.js');
    const bal = (await getPartyBalances(fakeClient as never, co, 'CUSTOMER', {} as never)).rows[0].currencies.map((x) => [x.currency, Math.round(x.balance * 100) / 100]);
    // افتتاحي دائن 500 + 300 فواتير − 60 دفعات = −260
    assert.deepEqual(bal, [['EGP', -260]]);
    await app.close();
  } finally {
    setPoolOverrideForTests(null);
    await db.query('ROLLBACK');
    await db.end();
  }
});
