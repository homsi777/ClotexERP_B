import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** مندوب الزبون: ربط اختياري بموظف، لقطة على الفاتورة والمرتجع، وتقرير المبيعات حسب المندوب بصافي المرتجعات. */
test('customer sales rep: snapshot per sale, history preserved on change, net of returns by currency and unit', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'sr_' + randomUUID().replaceAll('-', '');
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

    const co = randomUUID(), adm = randomUUID(), wh = randomUUID(), it = randomUUID(), r1 = randomUUID(), r2 = randomUUID(), r3 = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [adm, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W1','م')", [wh, co]);
    await q("INSERT INTO fabric_items(id,company_id,name,internal_code,is_active) VALUES ($1,$2,'خامة','A1',true)", [it, co]);
    await q("INSERT INTO sales_reps(id,company_id,full_name,is_active) VALUES ($1,$4,'مندوب أول',true),($2,$4,'مندوب ثانٍ',true),($3,$4,'مندوب موقوف',false)", [r1, r2, r3, co]);
    const roll = async (code: string) => (await q("INSERT INTO fabric_rolls(company_id,item_id,warehouse_id,barcode,length_m,width_cm,gsm,status,unit_cost,currency_code) VALUES ($1,$2,$3,$4,100,150,200,'AVAILABLE',5,'EGP') RETURNING id", [co, it, wh, code]))[0].id as string;
    const rolls = [await roll('0000001'), await roll('0000002'), await roll('0000003')];
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const token = signAuthToken({ sub: adm, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const call = (method: 'GET' | 'POST' | 'PUT', path: string, payload?: unknown) => app.inject({ method, url: path, headers: { authorization: `Bearer ${token}` }, payload: payload as never });
    const cust = { phone: '', email: '', address: '', notes: '' };

    // ───── بطاقة الزبون ─────
    const reps = (await call('GET', '/api/customers/sales-reps')).json().data as Array<{ id: string }>;
    assert.deepEqual(reps.map((r) => r.id).sort(), [r1, r2].sort(), 'المندوبون النشطون فقط');
    const newRep = await call('POST', '/api/customers/sales-reps', { fullName: 'مندوب جديد', phone: '0999' });
    assert.equal(newRep.statusCode, 201, newRep.body);
    assert.equal((await call('POST', '/api/customers/sales-reps', { fullName: 'مندوب جديد' })).statusCode, 400, 'اسم مكرر مرفوض');
    const nrId = newRep.json().data.id as string;
    assert.equal((await call('PUT', `/api/customers/sales-reps/${nrId}`, { isActive: false })).statusCode, 200);
    assert.equal(((await call('GET', '/api/customers/sales-reps?all=1')).json().data as unknown[]).length, 4, 'all=1 يشمل غير النشطين');
    const c1 = await call('POST', '/api/customers', { ...cust, name: 'زبون 1', salesRepId: r1 });
    assert.equal(c1.statusCode, 201, c1.body);
    const custA = c1.json().data.id as string;
    assert.equal(c1.json().data.sales_rep_id, r1);
    assert.equal((await call('POST', '/api/customers', { ...cust, name: 'x', salesRepId: r3 })).statusCode, 400, 'مندوب موقوف مرفوض');
    assert.equal((await call('POST', '/api/customers', { ...cust, name: 'x', salesRepId: randomUUID() })).statusCode, 400, 'موظف غير موجود');
    const c2 = await call('POST', '/api/customers', { ...cust, name: 'زبون 2' });
    assert.equal(c2.statusCode, 201, 'المندوب اختياري');
    const custB = c2.json().data.id as string;
    assert.equal(c2.json().data.sales_rep_id, null);
    // تعديل بلا ذكر المندوب لا يزيله
    assert.equal((await call('PUT', `/api/customers/${custA}`, { ...cust, name: 'زبون 1 (معدّل)' })).statusCode, 200);
    assert.equal((await call('GET', `/api/customers/${custA}`)).json().data.sales_rep_id, r1);
    const list = (await call('GET', `/api/customers?salesRepId=${r1}`)).json().data as Array<{ id: string; sales_rep_name: string }>;
    assert.deepEqual(list.map((x) => x.id), [custA]);
    assert.equal(list[0].sales_rep_name, 'مندوب أول');
    assert.deepEqual((await call('GET', '/api/customers?salesRepId=none')).json().data.map((x: { id: string }) => x.id), [custB]);

    // ───── لقطة الفاتورة ─────
    const { createSalesInvoice, confirmSalesInvoice } = await import('../services/salesInvoiceService.js');
    const sale = (customerId: string, rollId: string, qty: number) => createSalesInvoice(fakeClient as never, co, adm, {
      invoiceNo: 'x', invoiceDate: new Date().toISOString().slice(0, 10), customerId, currencyCode: 'EGP', convertToUsd: false,
      subtotal: qty * 100, discountTotal: 0, taxTotal: 0, totalAmount: qty * 100, paidAmount: 0, remainingAmount: qty * 100, confirm: false,
      lines: [{ fabricRollId: rollId, fabricItemId: it, description: 'قماش', quantity: qty, unit: 'meter', unitPrice: 100, lineDiscount: 0, lineTax: 0, lineTotal: qty * 100 }],
    });
    const s1 = await sale(custA, rolls[0], 10);
    assert.equal((await q('SELECT sales_rep_id FROM sales_invoices WHERE id=$1', [s1.id]))[0].sales_rep_id, r1, 'لقطة عند الإنشاء');
    await confirmSalesInvoice(fakeClient as never, co, adm, s1.id);
    // تغيير مندوب الزبون: المبيعات السابقة تبقى للمندوب السابق
    assert.equal((await call('PUT', `/api/customers/${custA}`, { ...cust, name: 'زبون 1', salesRepId: r2 })).statusCode, 200);
    assert.equal((await q('SELECT sales_rep_id FROM sales_invoices WHERE id=$1', [s1.id]))[0].sales_rep_id, r1, 'مبيعات سابقة للمندوب السابق');
    const s2 = await sale(custA, rolls[1], 5);
    await confirmSalesInvoice(fakeClient as never, co, adm, s2.id);
    assert.equal((await q('SELECT sales_rep_id FROM sales_invoices WHERE id=$1', [s2.id]))[0].sales_rep_id, r2, 'مبيعات جديدة للمندوب الجديد');
    const s3 = await sale(custB, rolls[2], 2);
    await confirmSalesInvoice(fakeClient as never, co, adm, s3.id);
    assert.equal((await q('SELECT sales_rep_id FROM sales_invoices WHERE id=$1', [s3.id]))[0].sales_rep_id, null, 'زبون بلا مندوب');

    // ───── المرتجعات: المرتبط بفاتورة يتبع مندوبها، وغير المرتبط يتبع مندوب الزبون الحالي ─────
    const ret = async (no: string, original: string | null, qty: number) => {
      const id = (await q(
        `INSERT INTO return_invoices(company_id,return_no,return_type,customer_id,original_sales_invoice_id,settlement_type,currency_code,exchange_rate_to_usd,subtotal,total_amount,subtotal_usd,total_amount_usd,status,return_date)
         VALUES ($1,$2,'SALES_RETURN',$3,$4,'CREDIT_BALANCE','EGP',1,$5,$5,$5,$5,'CONFIRMED',current_date) RETURNING id`, [co, no, custA, original, qty * 100]))[0].id as string;
      await q("INSERT INTO return_invoice_lines(company_id,return_invoice_id,description,quantity,unit,unit_price,line_total) VALUES ($1,$2,'مرتجع',$3,'meter',100,$4)", [co, id, qty, qty * 100]);
      const { snapshotReturnSalesRep } = await import('../services/salesRepService.js');
      await snapshotReturnSalesRep(fakeClient as never, co, id);
      return id;
    };
    const rLinked = await ret('R-1', s1.id, 2); // فاتورة المندوب الأول
    const rFree = await ret('R-2', null, 1); // زبون مندوبه الحالي الثاني
    assert.equal((await q('SELECT sales_rep_id FROM return_invoices WHERE id=$1', [rLinked]))[0].sales_rep_id, r1);
    assert.equal((await q('SELECT sales_rep_id FROM return_invoices WHERE id=$1', [rFree]))[0].sales_rep_id, r2);

    // ───── التقرير: صافي بعد المرتجعات، عملات ووحدات منفصلة ─────
    const rep = (await call('GET', '/api/reports/sales/by-agent')).json().report.rows as Array<Record<string, unknown>>;
    const row = (name: string) => rep.find((r) => r.agent_name === name && r.currency_code === 'EGP')!;
    const a = row('مندوب أول'), b = row('مندوب ثانٍ'), n = row('بلا مندوب');
    assert.deepEqual([a.gross_amount, a.returns_amount, a.net_amount, a.net_meters], [1000, 200, 800, 8]);
    assert.deepEqual([b.gross_amount, b.returns_amount, b.net_amount, b.net_meters], [500, 100, 400, 4]);
    assert.deepEqual([n.gross_amount, n.net_amount, n.net_meters], [200, 200, 2]);
    assert.equal(rep.length, 3);
    assert.deepEqual([a.yards_sold, a.kg_sold], [0, 0], 'الوحدات منفصلة');
    const only1 = (await call('GET', `/api/reports/sales/by-agent?salesRepId=${r1}`)).json().report.rows as Array<Record<string, unknown>>;
    assert.deepEqual(only1.map((r) => r.agent_name), ['مندوب أول']);
    const none = (await call('GET', '/api/reports/sales/by-agent?salesRepId=none')).json().report.rows as Array<Record<string, unknown>>;
    assert.deepEqual(none.map((r) => r.agent_name), ['بلا مندوب']);
    assert.equal((await call('GET', `/api/reports/sales/by-item?salesRepId=${r1}`)).statusCode, 200);

    // ───── أرصدة العملاء حسب المندوب الحالي ─────
    const bal = (await call('GET', `/api/party-balances/customers?salesRepId=${r2}`)).json().data.rows as Array<{ id: string }>;
    assert.deepEqual(bal.map((x) => x.id), [custA]);
    setPoolOverrideForTests(null);
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
