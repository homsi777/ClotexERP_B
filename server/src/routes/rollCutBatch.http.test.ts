import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** قص عدة خامات لنفس الزبون دفعة واحدة: ذرّي، يعيد استخدام محرك القص، فاتورة لكل قصة مسعَّرة. */
test('roll cut batch: several materials for one customer in a single atomic request', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'cb_' + randomUUID().replaceAll('-', '');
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

    const co = randomUUID(), adm = randomUUID(), wh = randomUUID(), cust = randomUUID(), itA = randomUUID(), itB = randomUUID(), itC = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [adm, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W1','الرئيسي')", [wh, co]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل')", [cust, co]);
    await q("INSERT INTO fabric_items(id,company_id,name,internal_code,is_active) VALUES ($1,$4,'خامة أ','A1',true),($2,$4,'خامة ب','B2',true),($3,$4,'خامة ج','C3',true)", [itA, itB, itC, co]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const token = signAuthToken({ sub: adm, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const call = (method: 'GET' | 'POST', path: string, payload?: unknown) => app.inject({ method, url: path, headers: { authorization: `Bearer ${token}` }, payload: payload as never });

    const mk = async (item: string, barcode: string, len: number) => { const r = await call('POST', '/api/inventory/rolls', { itemId: item, warehouseId: wh, lengthM: len, widthCm: 150, gsm: 150, unitCost: 2, barcode }); assert.equal(r.statusCode, 201, r.body); return (await q('SELECT id FROM fabric_rolls WHERE barcode=$1', [barcode]))[0].id as string; };
    const rA = await mk(itA, '0002001', 100), rB = await mk(itB, '0002002', 80), rC = await mk(itC, '0002003', 60);
    const len = async (id: string) => Number((await q('SELECT length_m FROM fabric_rolls WHERE id=$1', [id]))[0].length_m);

    // 1) دفعة مسعَّرة: ثلاث خامات لنفس الزبون → ثلاث فواتير مؤكدة (فاتورة لكل قص كما المحرك الحالي)
    const ok = await call('POST', '/api/inventory/rolls/cut-batch', { customerId: cust, currencyCode: 'USD', cuts: [
      { originalRollId: rA, cutLengthM: 10, unitPrice: 5 }, { originalRollId: rB, cutLengthM: 20, unitPrice: 6 }, { originalRollId: rC, cutLengthM: 5.5, unitPrice: 7 },
    ] });
    assert.equal(ok.statusCode, 201, ok.body);
    const res = ok.json().data.results as Array<{ pricingStatus: string; invoice: { invoiceNo: string } | null; originalRoll: { remainingLengthM: number }; cutPiece: { barcode: string } }>;
    assert.equal(res.length, 3);
    assert.deepEqual(res.map((r) => r.pricingStatus), ['PRICED', 'PRICED', 'PRICED']);
    assert.equal(new Set(res.map((r) => r.invoice!.invoiceNo)).size, 3, 'فاتورة مستقلة لكل قصة');
    assert.deepEqual([await len(rA), await len(rB), await len(rC)], [90, 60, 54.5]);
    const invs = await q("SELECT total_amount::float AS t, customer_id FROM sales_invoices WHERE company_id=$1 AND document_status='CONFIRMED' ORDER BY total_amount", [co]);
    assert.deepEqual(invs.map((r) => r.t), [38.5, 50, 120]);
    assert.ok(invs.every((r) => r.customer_id === cust), 'كلها لنفس الزبون');

    // 2) ذرّية: قصة غير صالحة (أطول من التوب) تُلغي الدفعة كلها — لا خصم لأي توب
    const before = [await len(rA), await len(rB), await len(rC)];
    const bad = await call('POST', '/api/inventory/rolls/cut-batch', { customerId: cust, currencyCode: 'USD', cuts: [
      { originalRollId: rA, cutLengthM: 5, unitPrice: 5 }, { originalRollId: rB, cutLengthM: 999, unitPrice: 6 },
    ] });
    assert.equal(bad.statusCode, 400, bad.body);
    assert.match(String(bad.json().message ?? bad.json().error ?? bad.body), /القصة رقم 2/);
    assert.deepEqual([await len(rA), await len(rB), await len(rC)], before, 'لم يُخصم شيء');

    // 3) دفعة بلا تسعير (للمحاسب لاحقاً): قصوص معلّقة بلا فواتير
    const pend = await call('POST', '/api/inventory/rolls/cut-batch', { customerId: cust, deferPricing: true, cuts: [
      { originalRollId: rA, cutLengthM: 4 }, { originalRollId: rB, cutLengthM: 3 },
    ] });
    assert.equal(pend.statusCode, 201, pend.body);
    const pr = pend.json().data.results as Array<{ pricingStatus: string; invoice: unknown }>;
    assert.deepEqual(pr.map((r) => [r.pricingStatus, r.invoice]), [['PENDING', null], ['PENDING', null]]);
    assert.deepEqual([await len(rA), await len(rB)], [86, 57]);

    // 4) التحقق من الحدود
    assert.equal((await call('POST', '/api/inventory/rolls/cut-batch', { customerId: cust, cuts: [] })).statusCode, 400);
    setPoolOverrideForTests(null);
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
