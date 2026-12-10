import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('excel import: preview, errors, duplicates, no stock/GL side effects', {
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
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل أ'),($3,$2,'C2','عميل ب'),($4,$2,'C3','عميل ب')", [cust, co, randomUUID(), randomUUID()]);
    const adm = as('admin'), nb = as('nb');
    const rows = [
      { externalNo: 'E1', customer: 'عميل أ', date: '2026-11-01', material: 'COMO', design: '1003', colorName: 'أسود', colorCode: 'V5', qty: 1000, stage: 'قيد النسيج', deliveryDate: '2026-12-30' },
      { externalNo: 'E1', customer: 'عميل أ', date: '2026-11-01', material: 'COMO', design: '1003', colorName: 'بني', colorCode: 'V7', qty: 500, stage: 'مرحلة غريبة' },
      { externalNo: 'E2', customer: 'عميل غير موجود', material: 'COMO', colorName: 'أسود', qty: 10 },
      { externalNo: 'E3', customer: 'عميل ب', material: 'COMO', colorName: 'أسود', qty: 10 },
      { externalNo: 'E4', customer: 'عميل أ', material: 'COMO', colorName: 'أحمر', qty: 0 },
      { externalNo: 'E5', customer: 'عميل أ', material: 'COMO', colorName: 'أخضر', qty: 5 },
      { externalNo: 'E5', customer: 'عميل أ', material: 'COMO', colorName: 'أخضر', qty: 7 },
    ];
    assert.equal((await nb('POST', '/api/customer-orders/import/preview', { rows })).statusCode, 403);
    const pv = (await adm('POST', '/api/customer-orders/import/preview', { rows })).json().data;
    const st = pv.rows.map((r: any) => r.status);
    assert.deepEqual(st, ['OK', 'OK', 'ERROR', 'ERROR', 'ERROR', 'OK', 'ERROR']);
    assert.match(pv.rows[2].errors[0], /غير موجود/); assert.match(pv.rows[3].errors[0], /أكثر من عميل/); assert.match(pv.rows[4].errors[0], /الكمية/); assert.match(pv.rows[6].errors.join(), /مكرر/);
    assert.match(pv.rows[1].warnings.join(), /المرحلة/);
    const before = { cust: (await q('SELECT COUNT(*)::int n FROM customers'))[0].n, items: (await q('SELECT COUNT(*)::int n FROM fabric_items'))[0].n, colors: (await q('SELECT COUNT(*)::int n FROM fabric_colors'))[0].n };
    const cm = await adm('POST', '/api/customer-orders/import/commit', { rows });
    assert.equal(cm.statusCode, 200, cm.body);
    // E1 فقط تُستورد (E5 فيها سطر مكرر فلا تُستورد جزئياً)
    assert.equal(cm.json().data.created.length, 1); assert.equal(cm.json().data.created[0].lines, 2);
    const o = (await q("SELECT id,status,external_ref,expected_date::text FROM customer_orders WHERE company_id=$1", [co]))[0];
    assert.equal(o.status, 'pending_supply'); assert.equal(o.external_ref, 'E1');
    const tr = await q("SELECT l.color_name,t.stage,t.agreed_delivery_date::text d FROM customer_order_lines l JOIN customer_order_line_tracking t ON t.line_id=l.id ORDER BY l.line_no");
    assert.deepEqual(tr.map((x) => [x.color_name, x.stage, x.d]), [['أسود', 'WEAVING', '2026-12-30'], ['بني', 'NONE', null]]);
    // لا آثار جانبية: لا عملاء/خامات/ألوان جديدة، لا حجوزات ولا فواتير ولا حركات
    assert.deepEqual({ cust: (await q('SELECT COUNT(*)::int n FROM customers'))[0].n, items: (await q('SELECT COUNT(*)::int n FROM fabric_items'))[0].n, colors: (await q('SELECT COUNT(*)::int n FROM fabric_colors'))[0].n }, before);
    for (const t of ['inventory_roll_reservations', 'sales_invoices', 'journal_entries']) assert.equal((await q(`SELECT COUNT(*)::int n FROM ${t}`))[0].n, 0, t);
    // إعادة الاستيراد: E1 مكرر يُتخطى ولا ينشأ شيء
    const again = await adm('POST', '/api/customer-orders/import/commit', { rows: [rows[0], rows[1]] });
    assert.equal(again.json().data.created.length, 0); assert.equal(again.json().data.summary.duplicates, 2);
    assert.equal((await q('SELECT COUNT(*)::int n FROM customer_orders'))[0].n, 1);
  } finally {
    setPoolOverrideForTests(null as never);
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
