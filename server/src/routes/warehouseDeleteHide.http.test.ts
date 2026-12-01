import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** المستودع الفارغ يُحذف؛ من له بضائع/حركات/فواتير يُرفض حذفه (409) ويُخفى فقط، دون فقد أي بيانات. */
test('warehouse: empty is deletable, used is not (hide instead), config rows go with an empty one', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'wd_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    let sp = 0;
    const fake = {
      query: (sql: string, params?: unknown[]) => {
        const t = String(sql).trim().toUpperCase();
        if (t === 'BEGIN' || t.startsWith('BEGIN ')) return db.query(`SAVEPOINT sp${++sp}`);
        if (t === 'COMMIT') return db.query(`RELEASE SAVEPOINT sp${sp--}`);
        if (t === 'ROLLBACK') return db.query(`ROLLBACK TO SAVEPOINT sp${sp--}`);
        return db.query(sql, params);
      },
      release: () => undefined, on: () => undefined,
    };
    setPoolOverrideForTests({ connect: async () => fake, query: (sql: string, p?: unknown[]) => db.query(sql, p), on: () => undefined });
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;

    const co = randomUUID(), adm = randomUUID();
    const [empty, withRolls, withInvoice] = [randomUUID(), randomUUID(), randomUUID()];
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [adm, co]);
    for (const [id, code] of [[empty, 'E'], [withRolls, 'R'], [withInvoice, 'I']]) await q('INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,$3,$3)', [id, co, code]);
    await q("INSERT INTO warehouse_locations(company_id,warehouse_id,code,name) VALUES ($1,$2,'L1','موقع')", [co, empty]).catch(async () => {
      await q("INSERT INTO warehouse_locations(warehouse_id,code,name) VALUES ($1,'L1','موقع')", [empty]);
    });
    const item = randomUUID(), cust = randomUUID();
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'A1','خامة')", [item, co]);
    await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,status) VALUES ($1,'R1',$2,$3,10,'AVAILABLE')", [co, item, withRolls]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C','زبون')", [cust, co]);
    await q(`INSERT INTO sales_invoices(company_id,invoice_no,customer_id,invoice_date,currency_code,subtotal,total_amount,paid_amount,remaining_amount,payment_status,document_status,exchange_rate_to_usd,subtotal_usd,total_amount_usd,warehouse_id)
             VALUES ($1,'SI-1',$2,current_date,'USD',1,1,0,1,'unpaid','DRAFT',1,1,1,$3)`, [co, cust, withInvoice]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fake as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = signAuthToken({ sub: adm, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const call = (method: 'GET' | 'DELETE' | 'PATCH', path: string) => app.inject({ method, url: path, headers: { authorization: `Bearer ${tok}` } });

    const u1 = (await call('GET', `/api/warehouses/${empty}/usage`)).json().data;
    assert.equal(u1.canDelete, true);
    const u2 = (await call('GET', `/api/warehouses/${withRolls}/usage`)).json().data;
    assert.equal(u2.canDelete, false); assert.ok(u2.refs.some((r: { table: string; count: number }) => r.table === 'fabric_rolls' && r.count === 1));
    const u3 = (await call('GET', `/api/warehouses/${withInvoice}/usage`)).json().data;
    assert.equal(u3.canDelete, false, 'فاتورة مرتبطة تمنع الحذف (حتى لا يُصفَّر مرجعها)');

    // حذف المرفوض: 409 ولا يُحذف شيء
    const d2 = await call('DELETE', `/api/warehouses/${withRolls}`);
    assert.equal(d2.statusCode, 409, d2.body); assert.equal(d2.json().code, 'HAS_HISTORY');
    assert.equal((await call('DELETE', `/api/warehouses/${withInvoice}`)).statusCode, 409);
    assert.equal(Number((await q('SELECT count(*)::int AS n FROM warehouses WHERE id = ANY($1::uuid[])', [[withRolls, withInvoice]]))[0].n), 2, 'لم يُحذف شيء');
    assert.equal(Number((await q('SELECT count(*)::int AS n FROM fabric_rolls WHERE warehouse_id=$1', [withRolls]))[0].n), 1, 'الأتواب سليمة');
    assert.equal(Number((await q('SELECT count(*)::int AS n FROM sales_invoices WHERE warehouse_id=$1', [withInvoice]))[0].n), 1, 'مرجع الفاتورة سليم');

    // الإخفاء بدل الحذف: toggle يخفيه وتبقى بياناته
    assert.equal((await call('PATCH', `/api/warehouses/${withRolls}/toggle-status`)).json().data.is_active, false);
    assert.equal(Number((await q('SELECT count(*)::int AS n FROM fabric_rolls WHERE warehouse_id=$1', [withRolls]))[0].n), 1);

    // المستودع الفارغ يُحذف نهائياً مع موقعه، ويُسجَّل
    const d1 = await call('DELETE', `/api/warehouses/${empty}`);
    assert.equal(d1.statusCode, 200, d1.body);
    assert.equal(Number((await q('SELECT count(*)::int AS n FROM warehouses WHERE id=$1', [empty]))[0].n), 0);
    assert.equal(Number((await q("SELECT count(*)::int AS n FROM audit_logs WHERE company_id=$1 AND action='WAREHOUSE_DELETED'", [co]))[0].n), 1);
    assert.equal((await call('DELETE', `/api/warehouses/${randomUUID()}`)).statusCode, 404);
    await app.close();
  } finally {
    setPoolOverrideForTests(null as never);
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
