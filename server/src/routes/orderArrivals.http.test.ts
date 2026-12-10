import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('arrivals: code-based match, priority allocation, no auto reservation, alerts', {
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
    const cust = randomUUID(), cust2 = randomUUID(), wh = randomUUID(), whRaw = randomUUID(), item = randomUUID(), item2 = randomUUID();
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$3,'C1','عميل أ'),($2,$3,'C2','عميل ب')", [cust, cust2, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name,fabric_stage) VALUES ($1,$3,'W','جاهز','FINISHED'),($2,$3,'R','خام','RAW')", [wh, whRaw, co]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$3,'1003','COMO'),($2,$3,'2000','COMO')", [item, item2, co]);
    const color = (await q("INSERT INTO fabric_colors(company_id,color_code,name_ar) VALUES ($1,'V5','أسود') RETURNING id", [co]))[0].id as string;
    const roll = async (bc: string, it: string, w: string, len: number) => (await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,color_id,length_m,status) VALUES ($1,$2,$3,$4,$5,$6,'AVAILABLE') RETURNING id", [co, bc, it, w, color, len]))[0].id as string;
    await roll('A1', item, wh, 300); await roll('A2', item, wh, 100);
    await roll('X1', item2, wh, 999);   // كود دسان مختلف رغم تطابق الاسم → لا يُطابق
    await roll('R1', item, whRaw, 500); // مخزن خام → لا يُحتسب
    const mk = async (no: string, cu: string, qty: number, expected: string) => {
      const o = (await q("INSERT INTO customer_orders(company_id,order_no,customer_id,status,expected_date,order_date) VALUES ($1,$2,$3,'pending_supply',$4,'2026-01-01') RETURNING id", [co, no, cu, expected]))[0].id as string;
      return (await q("INSERT INTO customer_order_lines(company_id,order_id,line_no,material_name,roll_no,color_code,color_name,length,unit_type) VALUES ($1,$2,1,'COMO','1003','V5','أسود',$3,'meter') RETURNING id", [co, o, qty]))[0].id as string;
    };
    const lA = await mk('1', cust, 300, '2030-03-01'), lB = await mk('2', cust2, 300, '2030-02-01');
    const adm = as('admin');
    const res = await adm('GET', '/api/customer-orders/arrivals');
    assert.equal(res.statusCode, 200, res.body);
    const groups = res.json().data as any[];
    assert.equal(groups.length, 1);
    const g = groups[0];
    assert.equal(g.availableQty, 400, 'جاهز فقط، بنفس كود الدسان');
    assert.equal(g.needQty, 600);
    // أقرب موعد تسليم أولاً: الطلبية 2 تأخذ 300 والطلبية 1 تأخذ 100
    assert.deepEqual(g.lines.map((l: any) => [l.orderNo, l.suggested]), [['2', 300], ['1', 100]]);
    // عاجل يتقدّم على الموعد
    await adm('PUT', `/api/customer-orders/tracking/lines/${lA}`, { priority: 'URGENT' });
    const g2 = (await adm('GET', '/api/customer-orders/arrivals')).json().data[0];
    assert.deepEqual(g2.lines.map((l: any) => [l.orderNo, l.suggested]), [['1', 300], ['2', 100]]);
    // لا حجز تلقائي
    assert.equal((await q("SELECT COUNT(*)::int n FROM inventory_roll_reservations"))[0].n, 0);
    assert.equal((await q("SELECT COUNT(*)::int n FROM fabric_rolls WHERE status<>'AVAILABLE'"))[0].n, 0);
    // التنبيه (وصول جديد) عبر مركز التنبيهات
    const { computeAlerts, DEFAULT_ALERT_SETTINGS } = await import('../services/alertCenterService.js');
    const alerts = await computeAlerts(fakeClient as never, co, { ...DEFAULT_ALERT_SETTINGS });
    const arr = alerts.filter((a) => a.type === 'ORDER_STOCK_ARRIVAL');
    assert.equal(arr.length, 1); assert.match(arr[0].title, /COMO/);
    // خارج الأسبوع: لا تنبيه وصول لكن الشاشة تبقى
    await q("UPDATE fabric_rolls SET created_at=now()-interval '30 days'");
    assert.equal((await computeAlerts(fakeClient as never, co, { ...DEFAULT_ALERT_SETTINGS })).filter((a) => a.type === 'ORDER_STOCK_ARRIVAL').length, 0);
    assert.equal((await adm('GET', '/api/customer-orders/arrivals')).json().data.length, 1);
    // احتمال التأخر
    await adm('PUT', `/api/customer-orders/tracking/lines/${lB}`, { expectedReadyDate: '2030-06-01' });
    assert.equal((await computeAlerts(fakeClient as never, co, { ...DEFAULT_ALERT_SETTINGS })).filter((a) => a.type === 'ORDER_AT_RISK').length, 1);
    // طلبات الحجز من المرش
    const rr = await adm('POST', '/api/customer-orders/reservation-requests', { lineId: lA, qty: 100 });
    assert.equal(rr.statusCode, 200, rr.body);
    assert.equal((await adm('POST', '/api/customer-orders/reservation-requests', { lineId: lA, qty: 50 })).statusCode, 409, 'طلب معلّق واحد لكل بند');
    assert.equal((await adm('POST', '/api/customer-orders/reservation-requests', { lineId: lB, qty: 9999 })).statusCode, 409, 'تجاوز المتبقي');
    const pend = (await adm('GET', '/api/customer-orders/reservation-requests')).json().data as any[];
    assert.equal(pend.length, 1); assert.equal(pend[0].order_no, '1');
    assert.equal((await computeAlerts(fakeClient as never, co, { ...DEFAULT_ALERT_SETTINGS })).filter((a) => a.type === 'RESERVATION_REQUEST').length, 1);
    const id = rr.json().data.id as string;
    assert.equal((await adm('POST', `/api/customer-orders/reservation-requests/${id}/close`, { action: 'REJECT' })).statusCode, 400, 'سبب الرفض إلزامي');
    assert.equal((await adm('POST', `/api/customer-orders/reservation-requests/${id}/close`, { action: 'REJECT', reason: 'البضاعة محجوزة لعميل آخر' })).statusCode, 200);
    assert.equal((await adm('POST', `/api/customer-orders/reservation-requests/${id}/close`, { action: 'REJECT', reason: 'x' })).statusCode, 409);
    assert.equal(((await adm('GET', '/api/customer-orders/reservation-requests')).json().data as any[]).length, 0);
    assert.equal((await q("SELECT COUNT(*)::int n FROM inventory_roll_reservations"))[0].n, 0, 'الطلب لا يحجز');
    const rep = (await adm('GET', '/api/customer-orders/reports/summary')).json().data;
    assert.equal(rep.lines, 2); assert.equal(rep.quantities.ordered.meter, 600); assert.equal(rep.quantities.ordered.kg, 0); assert.equal(rep.counts.atRisk, 1);
    assert.equal(rep.samples.approvalRatePct, null);
  } finally {
    setPoolOverrideForTests(null as never);
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
