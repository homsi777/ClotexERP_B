import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** استيراد كشف حساب عميل بعملة واحدة: سعر الصرف اختياري، والقيود والرصيد الافتتاحي بالعملة الأصلية بلا عملة ثانية. */
test('legacy statement import: optional exchange rate, one currency stays one currency', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'li_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const co = randomUUID(), cust = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','جوردو')", [cust, co]);

    const { importLegacyStatementAsRealRecords } = await import('./customerLegacyImportService.js');
    const base = { companyId: co, userId: null, customerId: cust, fileName: 'كشف.xlsx', currencyCode: 'EGP' };
    // سند قبض (دائن 800000) وقيد مدين: بلا سعر صرف نهائياً
    const res = await importLegacyStatementAsRealRecords(db as never, {
      ...base,
      rows: [
        { rowIndex: 1, headerRowIndex: 1, documentType: 'سند قبض', documentNo: 'R1', documentDate: '2026-01-10', credit: 800000, debit: 0 },
        { rowIndex: 2, headerRowIndex: 2, documentType: 'قيد', documentNo: 'J1', documentDate: '2026-01-12', credit: 0, debit: 5610.8 },
      ] as never,
      openingBalanceDebit: 1000,
      openingBalanceCredit: 0,
    });
    assert.equal(res.journalEntriesCreated, 2, JSON.stringify(res.skipped));
    assert.equal(res.openingBalancePosted, true);
    assert.ok(res.rateSource === 'STORED' || res.rateSource === 'UNKNOWN', 'بلا سعر مُدخَل: المخزَّن أو غير معروف');

    // كل قيود الزبون بعملة واحدة فقط (EGP): لا USD ثانية
    const ccys = (await q(`SELECT DISTINCT currency_code FROM journal_lines WHERE company_id=$1 AND party_id=$2`, [co, cust])).map((r) => r.currency_code);
    assert.deepEqual(ccys, ['EGP'], 'عملة واحدة فقط بالكشف');
    // الأرصدة: صف عملة واحد = 1000 + 5610.8 − 800000
    const { getPartyBalances } = await import('./partyBalancesService.js');
    const bal = await getPartyBalances(db as never, co, 'CUSTOMER', {} as never);
    const row = bal.rows.find((r: { id: string }) => r.id === cust)!;
    assert.equal(row.currencies.length, 1, 'ملخص عملة واحدة');
    assert.equal(row.currencies[0].currency, 'EGP');
    assert.equal(Math.round(row.currencies[0].balance * 100) / 100, Math.round((1000 + 5610.8 - 800000) * 100) / 100);

    // مع سعر مُدخَل صراحةً: يُقبل أيضاً والقيود تبقى بالعملة الأصلية
    const cust2 = randomUUID();
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C2','زبون 2')", [cust2, co]);
    const res2 = await importLegacyStatementAsRealRecords(db as never, {
      ...base, customerId: cust2, fileName: 'ثان.xlsx', exchangeRateToUsd: 50,
      rows: [{ rowIndex: 1, headerRowIndex: 1, documentType: 'قيد', documentNo: 'J9', documentDate: '2026-01-12', credit: 0, debit: 500 }] as never,
    });
    assert.equal(res2.rateSource, 'PROVIDED');
    assert.deepEqual((await q(`SELECT DISTINCT currency_code FROM journal_lines WHERE company_id=$1 AND party_id=$2`, [co, cust2])).map((r) => r.currency_code), ['EGP']);
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
