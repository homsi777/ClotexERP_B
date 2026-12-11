import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('murash state: awaiting review, accept, hold, meta, close by agreement', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'rr_' + randomUUID().replaceAll('-', '');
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
    const co = randomUUID(), user = randomUUID(), box = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active,default_currency_code) VALUES ($1,'TR','تركيا تجريبي',true,'TRY')", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [user, co]);
    const wk = randomUUID(), ac = randomUUID(), nobody = randomUUID();
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active,full_name) VALUES ($1,$4,'wk','x','warehouse',true,'موظف مخزن'),($2,$4,'ac','x','accountant',true,'محاسب'),($3,$4,'nb','x','viewer',true,'بلا صلاحيات')", [wk, ac, nobody, co]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const token = signAuthToken({ sub: user, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = (id: string, role: string, permissions: string[]) => signAuthToken({ sub: id, companyId: co, username: role, role, permissions, isPlatformAdmin: false });
    const T = { admin: token, wk: tok(wk, 'sales', ['customers.view', 'customers.manage']), ac: tok(ac, 'accountant', ['customers.view']), nb: tok(nobody, 'viewer', []) };
    const as = (who: keyof typeof T) => (method: 'GET' | 'PUT' | 'POST' | 'PATCH', path: string, payload?: unknown) => app.inject({ method, url: path, headers: { authorization: `Bearer ${T[who]}` }, payload: payload as never });
    const cust = randomUUID();
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل أ')", [cust, co]);
    const adm = as('admin'), nb = as('nb');
    const order = (await q("INSERT INTO customer_orders(company_id,order_no,customer_id,status) VALUES ($1,'5',$2,'draft') RETURNING id", [co, cust]))[0].id as string;
    const ln = (await q("INSERT INTO customer_order_lines(company_id,order_id,line_no,material_name,color_name,length,unit_type) VALUES ($1,$2,1,'COMO','أسود',1000,'meter') RETURNING id", [co, order]))[0].id as string;
    const M = `/api/customer-orders/${order}/murash`;
    assert.equal((await adm('POST', M, { action: 'accept' })).statusCode, 409, 'المسودة ليست مفتوحة');
    assert.equal((await adm('PATCH', `/api/customer-orders/${order}/status`, { status: 'pending_supply' })).statusCode, 200);
    assert.equal((await q('SELECT murash_state s FROM customer_orders WHERE id=$1', [order]))[0].s, 'AWAITING_REVIEW');
    const { computeAlerts, DEFAULT_ALERT_SETTINGS } = await import('../services/alertCenterService.js');
    assert.equal((await computeAlerts(fakeClient as never, co, { ...DEFAULT_ALERT_SETTINGS })).filter((a) => a.type === 'ORDER_AWAITING_MURASH').length, 1);
    assert.equal(((await adm('GET', '/api/customer-orders/murash-orders?state=AWAITING_REVIEW')).json().data as any[]).length, 1);
    assert.equal((await nb('POST', M, { action: 'accept' })).statusCode, 403);
    assert.equal((await adm('POST', M, { action: 'accept' })).statusCode, 200);
    assert.equal((await adm('POST', M, { action: 'accept' })).statusCode, 409);
    assert.equal((await adm('POST', M, { action: 'meta', deliveryMode: 'FULL_ONLY', priority: 'URGENT' })).statusCode, 200);
    const o = (await q('SELECT delivery_mode,order_priority,follow_up_user_id FROM customer_orders WHERE id=$1', [order]))[0];
    assert.equal(o.delivery_mode, 'FULL_ONLY'); assert.equal(o.order_priority, 'URGENT'); assert.ok(o.follow_up_user_id);
    assert.equal((await adm('POST', M, { action: 'meta', tolerancePct: 3 })).statusCode, 200);
    assert.equal(Number((await q('SELECT tolerance_pct t FROM customer_orders WHERE id=$1', [order]))[0].t), 3);
    assert.equal((await adm('POST', M, { action: 'meta', tolerancePct: 70 })).statusCode, 400);
    assert.equal((await adm('POST', M, { action: 'hold' })).statusCode, 400);
    assert.equal((await adm('POST', M, { action: 'hold', reason: 'العميل طلب الإيقاف' })).statusCode, 200);
    assert.equal((await adm('POST', M, { action: 'resume' })).statusCode, 200);
    // إغلاق باتفاق: سبب إلزامي، يُلغي المتبقي ويغلق الطلبية
    assert.equal((await adm('POST', M, { action: 'close_agreed' })).statusCode, 400);
    const cl = await adm('POST', M, { action: 'close_agreed', reason: 'اتفاق على 0 متبقٍ' });
    assert.equal(cl.statusCode, 200, cl.body);
    assert.equal(cl.json().data.closedQty, 1000);
    const f = (await q('SELECT status,murash_state FROM customer_orders WHERE id=$1', [order]))[0];
    assert.equal(f.status, 'completed'); assert.equal(f.murash_state, 'CLOSED_AGREED');
    assert.equal(Number((await q('SELECT cancelled_qty c FROM customer_order_line_tracking WHERE line_id=$1', [ln]))[0].c), 1000);
    assert.equal((await adm('POST', M, { action: 'hold', reason: 'x' })).statusCode, 409, 'مغلقة');

    // ربط الخام الاختياري
    const whRaw = randomUUID(), item = randomUUID();
    await q("INSERT INTO warehouses(id,company_id,code,name,fabric_stage) VALUES ($1,$2,'R','خام','RAW')", [whRaw, co]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'1003','COMO')", [item, co]);
    const o2 = (await q("INSERT INTO customer_orders(company_id,order_no,customer_id,status) VALUES ($1,'6',$2,'pending_supply') RETURNING id", [co, cust]))[0].id as string;
    const o3 = (await q("INSERT INTO customer_orders(company_id,order_no,customer_id,status) VALUES ($1,'7',$2,'pending_supply') RETURNING id", [co, cust]))[0].id as string;
    const mk = async (o: string) => (await q("INSERT INTO customer_order_lines(company_id,order_id,line_no,material_name,roll_no,color_name,length,unit_type) VALUES ($1,$2,1,'COMO','1003','أسود',500,'meter') RETURNING id", [co, o]))[0].id as string;
    const la = await mk(o2), lb = await mk(o3);
    const rr = (await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,status) VALUES ($1,'RAW1',$2,$3,200,'AVAILABLE') RETURNING id", [co, item, whRaw]))[0].id as string;
    const cand = (await adm('GET', `/api/customer-orders/tracking/lines/${la}/raw-candidates`)).json().data;
    assert.equal(cand.rolls.length, 1); assert.equal(cand.sameCodeLines.length, 2, 'يظهر البندان لاختيار الصحيح');
    assert.equal((await adm('POST', `/api/customer-orders/tracking/lines/${la}/raw-links`, { rollIds: [rr] })).statusCode, 200);
    assert.equal((await adm('POST', `/api/customer-orders/tracking/lines/${lb}/raw-links`, { rollIds: [rr] })).statusCode, 409, 'التوب مرتبط ببند آخر');
    const row = ((await adm('GET', '/api/customer-orders/tracking')).json().data.rows as any[]).find((x) => x.lineId === la);
    assert.equal(row.rawLinked, 200); assert.equal(row.reserved, 0, 'الخام ليس محجوزاً ولا جاهزاً');
    assert.equal((await q("SELECT status FROM fabric_rolls WHERE id=$1", [rr]))[0].status, 'AVAILABLE');
    assert.equal((await adm('POST', `/api/customer-orders/tracking/lines/${la}/raw-links/remove`, { rollId: rr })).statusCode, 200);
    assert.equal((await adm('POST', `/api/customer-orders/tracking/lines/${lb}/raw-links`, { rollIds: [rr] })).statusCode, 200);
  } finally {
    setPoolOverrideForTests(null as never);
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
