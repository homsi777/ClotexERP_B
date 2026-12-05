import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('legacy statement import: kg fabric invoices, discount without lines, opening, and resume (complete-missing) without duplicates', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'lg_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'L','ل',true)", [co]);
    const cust = (await q("INSERT INTO customers(company_id,code,name) VALUES ($1,'C1','عميل') RETURNING id", [co]))[0].id as string;
    const { ensureCompanyInvoiceGlAccounts } = await import('./glCoaService.js');
    await ensureCompanyInvoiceGlAccounts(db as never, co);
    const { importLegacyStatementAsRealRecords } = await import('./customerLegacyImportService.js');
    const { getPartyBalances } = await import('./partyBalancesService.js');

    const h = (rowIndex: number, o: Record<string, unknown>) => ({ rowIndex, headerRowIndex: rowIndex, ...o });
    const d = (rowIndex: number, headerRowIndex: number, o: Record<string, unknown>) => ({ rowIndex, headerRowIndex, ...o });
    const rows = [
      // فاتورة بالكيلو (فرو): كانت تُرفض «غير مربوط بدفعة خيط»
      h(2, { documentType: 'فاتورة بيع', documentNo: '10', documentDate: '2026-01-05', description: 'إذن 1', debit: 500, credit: 0 }),
      d(3, 2, { description: 'فرو', quantity: 20, unitPrice: 25, lineTotal: 500, unit: 'كجم' }),
      // فاتورة بالمتر مع تقريب كمية×سعر (42.5×0.01=0.425 مقابل 0.42)
      h(4, { documentType: 'فاتورة بيع', documentNo: '11', documentDate: '2026-01-06', description: 'إذن 2', debit: 100.42, credit: 0 }),
      d(5, 4, { description: 'قماش أ', quantity: 100, unitPrice: 1, lineTotal: 100, unit: 'متر' }),
      d(6, 4, { description: 'قماش ب', quantity: 42.5, unitPrice: 0.01, lineTotal: 0.42, unit: 'متر' }),
      // «خصم ممنوح»: فاتورة بيع بلا بنود وبقيمة دائنة → تُسجَّل كقيد
      h(7, { documentType: 'فاتورة بيع', documentNo: '12', documentDate: '2026-01-07', description: 'خصم ممنوح', debit: 0, credit: 8 }),
      // فاتورة شراء بكشف العميل: تُحمَّل على حساب العميل نفسه (دائن 50) لا على مورد تقني
      h(9, { documentType: 'فاتورة شراء', documentNo: '14', documentDate: '2026-01-09', description: 'شراء', debit: 0, credit: 50 }),
      // قيد دفعة
      h(8, { documentType: 'قيد مالي', documentNo: '13', documentDate: '2026-01-08', description: 'دفعة', debit: 0, credit: 300 }),
    ];
    const input = { companyId: co, userId: null, customerId: cust, fileName: 'كشف.xlsx', currencyCode: 'EGP', rows, openingBalanceDebit: 0, openingBalanceCredit: 1000 };
    const bal = async () => (await getPartyBalances(db as never, co, 'CUSTOMER', {} as never)).rows.find((r) => r.id === cust)?.currencies.map((x) => [x.currency, Math.round(x.balance * 100) / 100]);

    const r1 = await importLegacyStatementAsRealRecords(db as never, input as never);
    assert.equal(r1.invoicesCreated, 2, 'فاتورتا البيع (الكيلو والمتر) تُنشآن');
    assert.equal(r1.journalEntriesCreated, 3, 'قيد الدفعة + قيد «الخصم» بلا بنود + فاتورة الشراء');
    assert.equal(r1.openingBalancePosted, true);
    // الرصيد: افتتاحي دائن 1000 + 500 + 100.42 − 8 − 300 − 50 = −757.58 (دائن)
    assert.deepEqual(await bal(), [['EGP', -757.58]]);
    assert.equal(Number((await q('SELECT count(*)::int AS n FROM suppliers WHERE company_id=$1', [co]))[0].n), 0, 'لا مورد تقني: بنود الشراء على حساب العميل');

    // إعادة بلا استكمال: ترفض
    await assert.rejects(() => importLegacyStatementAsRealRecords(db as never, input as never), /مستورد مسبقاً/);
    // استكمال الناقص: لا يُكرّر شيئاً
    const r2 = await importLegacyStatementAsRealRecords(db as never, { ...input, completeMissing: true } as never);
    assert.deepEqual([r2.invoicesCreated, r2.journalEntriesCreated, r2.openingBalancePosted], [0, 0, false]);
    assert.equal((r2 as { alreadyPresent?: number }).alreadyPresent, 5);
    assert.deepEqual(await bal(), [['EGP', -757.58]]);

    // استيراد قديم ناقص (فاتورة بالكيلو + الافتتاحي مفقودان): الاستكمال يُعيد المفقود فقط
    await q("DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE company_id=$1 AND description LIKE 'رصيد افتتاحي من استيراد%')", [co]);
    await q("DELETE FROM journal_entries WHERE company_id=$1 AND description LIKE 'رصيد افتتاحي من استيراد%'", [co]);
    const r3 = await importLegacyStatementAsRealRecords(db as never, { ...input, completeMissing: true } as never);
    assert.deepEqual([r3.invoicesCreated, r3.journalEntriesCreated, r3.openingBalancePosted], [0, 0, true]);
    assert.deepEqual(await bal(), [['EGP', -757.58]]);
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
