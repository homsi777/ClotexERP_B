import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { classifyLegacyDoc } from './statementHistoryService.js';

test('classifyLegacyDoc يصنّف نوع المستند المستورد', () => {
  assert.equal(classifyLegacyDoc('سند قبض R1 — مستورد من a.xlsx'), 'receipts');
  assert.equal(classifyLegacyDoc('مرتجع بيع 5 — مستورد من a.xlsx'), 'salesReturns');
  assert.equal(classifyLegacyDoc('فاتورة شراء 14 — مستورد من a.xlsx'), 'purchases');
  assert.equal(classifyLegacyDoc('قيد مالي 3 — مستورد من a.xlsx'), 'otherJournals');
});

test('كشوف العملاء التاريخية: بتاريخها الأصلي ولكل عملة، بلا الرصيد الافتتاحي، وفلتر تاريخية/جديدة/الكل', { skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1' }, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'sh_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { getStatementHistory } = await import('./statementHistoryService.js');
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'SH','sh')", [co]);
    const cust = (await q("INSERT INTO customers(company_id,code,name) VALUES ($1,'C1','ع') RETURNING id", [co]))[0].id;
    const gl = (await q("INSERT INTO gl_accounts(company_id,code,name,account_type) VALUES ($1,'1','AR','ASSET') RETURNING id", [co]))[0].id;
    const inv = (d: string, no: string, notes: string, total: number, cur: string) =>
      q("INSERT INTO sales_invoices(company_id,invoice_no,customer_id,invoice_date,document_status,currency_code,total_amount,notes) VALUES ($1,$2,$3,$4,'CONFIRMED',$5,$6,$7)", [co, no, cust, d, cur, total, notes]);
    await inv('2025-03-10', 'S1', 'مستورد من كشف حساب قديم — رقم المستند الأصلي: 1', 1000, 'EGP'); // تاريخية
    await inv('2026-11-05', 'S2', 'عادية', 300, 'EGP');                                                // جديدة
    const je = async (d: string, src: string, desc: string, debit: number, credit: number, cur: string, n: string) => {
      const id = (await q("INSERT INTO journal_entries(company_id,entry_no,entry_date,description,source_type,status) VALUES ($1,$2,$3,$4,$5,'POSTED') RETURNING id", [co, n, d, desc, src]))[0].id;
      await q("INSERT INTO journal_lines(company_id,entry_id,line_no,gl_account_id,party_type,party_id,debit,credit,currency_code) VALUES ($1,$2,1,$3,'CUSTOMER',$4,$5,$6,$7)", [co, id, gl, cust, debit, credit, cur]);
    };
    await je('2025-04-01', 'MANUAL', 'سند قبض R1 — مستورد من a.xlsx', 0, 800, 'EGP', 'J1');
    await je('2025-04-02', 'MANUAL', 'مرتجع بيع 7 — مستورد من a.xlsx', 0, 100, 'EGP', 'J2');
    await je('2025-04-03', 'MANUAL', 'سند دفع P1 — مستورد من a.xlsx', 50, 0, 'USD', 'J3');
    await je('2025-01-01', 'OPENING', 'رصيد افتتاحي من استيراد كشف حساب: a.xlsx', 5000, 0, 'EGP', 'J4'); // لا يُحتسب
    await q("INSERT INTO vouchers(company_id,voucher_no,voucher_type,party_name,amount,voucher_date,status,currency_code,party_type) VALUES ($1,'V1','RECEIPT','ع',200,'2026-11-06','CONFIRMED','EGP','CUSTOMER')", [co]);

    const sum = (r: Awaited<ReturnType<typeof getStatementHistory>>, kind: string, cur: string) => r.rows.filter((x) => x.kind === kind && x.currency === cur).reduce((s, x) => s + x.total, 0);
    const hist = await getStatementHistory(db as never, co, '2025-01-01', '2026-12-31', 'historical');
    assert.equal(sum(hist, 'sales', 'EGP'), 1000); assert.equal(sum(hist, 'receipts', 'EGP'), 800);
    assert.equal(sum(hist, 'salesReturns', 'EGP'), 100); assert.equal(sum(hist, 'payments', 'USD'), 50);
    assert.equal(sum(hist, 'payments', 'EGP'), 0);
    assert.equal(hist.rows.reduce((s, x) => s + (x.kind === 'otherJournals' ? x.total : 0), 0), 0, 'الرصيد الافتتاحي لا يُحتسب');
    const fresh = await getStatementHistory(db as never, co, '2025-01-01', '2026-12-31', 'new');
    assert.equal(sum(fresh, 'sales', 'EGP'), 300); assert.equal(sum(fresh, 'receipts', 'EGP'), 200);
    const all = await getStatementHistory(db as never, co, '2025-01-01', '2026-12-31', 'all');
    assert.equal(sum(all, 'sales', 'EGP'), 1300); assert.equal(sum(all, 'receipts', 'EGP'), 1000);
    // فترة لا تشمل التاريخي ⇒ يحتسب بتاريخه الأصلي
    const only2026 = await getStatementHistory(db as never, co, '2026-01-01', '2026-12-31', 'all');
    assert.equal(sum(only2026, 'sales', 'EGP'), 300);
  } finally { await db.query('ROLLBACK').catch(() => undefined); await db.end(); }
});
