import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('cartela warehouses: link set per branch; list filtered by stock of the linked item in the chosen warehouses', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'cw_' + randomUUID().replaceAll('-', '');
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
    const a = randomUUID(), b = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','أ',true),($2,'B','ب',true)", [a, b]);
    const admin = randomUUID();
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [admin, a]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    for (const c of [a, b]) await setCompanyActivationStatus(fakeClient as never, c, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);

    const wh = async (co: string, code: string, name: string) => (await q('INSERT INTO warehouses(company_id,code,name) VALUES ($1,$2,$3) RETURNING id', [co, code, name]))[0].id as string;
    const ready = await wh(a, 'R', 'مستودع الجاهز'), raw = await wh(a, 'W', 'مستودع الخام'), otherCoWh = await wh(b, 'X', 'مستودع فرع آخر');
    const item = async (code: string) => (await q('INSERT INTO fabric_items(company_id,internal_code,name) VALUES ($1,$2,$2) RETURNING id', [a, code]))[0].id as string;
    const itA = await item('ITA'), itB = await item('ITB');
    const roll = async (itemId: string, w: string, bc: string, len: number, basis: 'LENGTH' | 'WEIGHT', status = 'AVAILABLE') =>
      q('INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,actual_weight_kg,entry_basis,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [a, bc, itemId, w, len, basis === 'WEIGHT' ? len : null, basis, status]);
    await roll(itA, ready, 'R1', 100, 'LENGTH'); await roll(itA, ready, 'R2', 100, 'LENGTH'); await roll(itA, ready, 'R3', 50, 'WEIGHT');
    await roll(itA, ready, 'R4', 999, 'LENGTH', 'SOLD'); // مباع: لا يُحسب
    await roll(itA, raw, 'R5', 70, 'LENGTH'); await roll(itB, raw, 'R6', 30, 'LENGTH');
    const cart = async (title: string, fabricItem: string | null) => (await q('INSERT INTO cartela_labels(company_id,title,art_code,serial_no,fabric_item_id) VALUES ($1,$2,$2,$2,$3) RETURNING id', [a, title, fabricItem]))[0].id as string;
    const c1 = await cart('K1', itA), c2 = await cart('K2', itB), c3 = await cart('K3', null);

    const { signAuthToken } = await import('../middleware/auth.js');
    const tok = signAuthToken({ sub: admin, companyId: a, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const call = (method: 'GET' | 'PUT', path: string, payload?: unknown) =>
      app.inject({ method, url: path, headers: { authorization: `Bearer ${tok}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });

    // بلا ربط: الجميع في القائمة وبلا حقول مخزون
    let r = (await call('GET', '/api/cartela')).json().data as Array<Record<string, unknown>>;
    assert.equal(r.length, 3); assert.ok(r.every((x) => !('stock_rolls' in x)));
    // ربط مستودعات: مستودعات الفرع فقط (مستودع فرع آخر يُتجاهل)
    const put = await call('PUT', '/api/cartela/warehouses', { warehouseIds: [ready, otherCoWh] });
    assert.equal(put.statusCode, 200, put.body); assert.equal(put.json().data.linked, 1);
    const whs = (await call('GET', '/api/cartela/warehouses')).json().data as Array<{ id: string; linked: boolean }>;
    assert.deepEqual(whs.filter((w) => w.linked).map((w) => w.id), [ready]); assert.equal(whs.length, 2, 'مستودعات الفرع فقط');
    // فلتر الجاهز: K1 فقط بمتاحه (3 أتواب: 200 م + 50 كجم؛ المباع لا يُحسب)
    r = (await call('GET', `/api/cartela?warehouseIds=${ready}`)).json().data;
    assert.deepEqual(r.map((x) => x.title), ['K1']);
    assert.deepEqual([r[0].stock_rolls, Number(r[0].stock_meters), Number(r[0].stock_kg)], [3, 200, 50]);
    // فلتر الخام: K1 (توب واحد 70 م) و K2؛ غير المربوطة بصنف (K3) لا تظهر
    r = (await call('GET', `/api/cartela?warehouseIds=${raw}`)).json().data;
    assert.deepEqual(r.map((x) => x.title).sort(), ['K1', 'K2']);
    assert.equal(Number(r.find((x) => x.title === 'K1')!.stock_meters), 70);
    // الاثنان معاً: K1 يجمع المستودعين
    r = (await call('GET', `/api/cartela?warehouseIds=${ready},${raw}`)).json().data;
    assert.equal(Number(r.find((x) => x.title === 'K1')!.stock_rolls), 4);
    // يتوافق مع البحث
    r = (await call('GET', `/api/cartela?warehouseIds=${raw}&search=K2`)).json().data;
    assert.deepEqual(r.map((x) => x.title), ['K2']);
    // إلغاء كل الربط
    assert.equal((await call('PUT', '/api/cartela/warehouses', { warehouseIds: [] })).json().data.linked, 0);
    void c1; void c2; void c3;
    await app.close();
  } finally {
    setPoolOverrideForTests(null);
    await db.query('ROLLBACK');
    await db.end();
  }
});
