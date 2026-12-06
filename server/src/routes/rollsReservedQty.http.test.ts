import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('rolls list: reserved_qty = full roll, or only the draft line part (meter / yard / kg); 0 when not reserved', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'rq_' + randomUUID().replaceAll('-', '');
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
    const a = randomUUID(), admin = randomUUID(), wh = randomUUID(), item = randomUUID(), cust = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','أ',true)", [a]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [admin, a]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, a, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W','مخزن')", [wh, a]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'F1','فرو')", [item, a]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل')", [cust, a]);

    const roll = async (barcode: string, len: number, status: string, entry = 'LENGTH') =>
      (await q('INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,status,entry_basis) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [a, barcode, item, wh, len, status, entry]))[0].id as string;
    const free = await roll('Q-FREE', 100, 'AVAILABLE');
    const full = await roll('Q-FULL', 100, 'RESERVED'); // محجوز بلا بند مسودة → كامل التوب
    const part = await roll('Q-PART', 100, 'RESERVED'); // بند 40 م من 100
    const yard = await roll('Q-YARD', 100, 'RESERVED'); // بند 10 يارد = 9.144 م
    const over = await roll('Q-OVER', 100, 'RESERVED'); // بند أكبر من التوب → لا يتجاوزه
    const kg = await roll('Q-KG', 12, 'RESERVED', 'WEIGHT'); // توب وزن 12 كغ، بند 5 كغ
    const dmg = await roll('Q-DMG', 30, 'DAMAGED');
    void free; void full; void dmg;

    const inv = (await q(`INSERT INTO sales_invoices(company_id,invoice_no,customer_id,invoice_date,document_status,currency_code,subtotal,total_amount,remaining_amount)
      VALUES ($1,'DRAFT-1',$2,current_date,'DRAFT','EGP',0,0,0) RETURNING id`, [a, cust]))[0].id as string;
    let line = 0;
    const draftLine = (rollId: string, qty: number, unit: string) =>
      q(`INSERT INTO sales_invoice_lines(company_id,invoice_id,line_no,fabric_roll_id,quantity,unit) VALUES ($1,$2,$3,$4,$5,$6)`, [a, inv, ++line, rollId, qty, unit]);
    // بعض إصدارات المخطط تحصر الوحدة بـ meter/yard فقط؛ الترحيل 051 أضاف kg
    await draftLine(part, 40, 'meter');
    await draftLine(yard, 10, 'yard');
    await draftLine(over, 500, 'meter');
    await draftLine(kg, 5, 'kg');

    const { signAuthToken } = await import('../middleware/auth.js');
    const tok = signAuthToken({ sub: admin, companyId: a, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const r = (await app.inject({ method: 'GET', url: '/api/inventory/rolls?pageSize=50&status=&sortBy=barcode&sortDir=asc', headers: { authorization: `Bearer ${tok}` } })).json();
    const by = Object.fromEntries((r.data as Array<{ barcode: string; reserved_qty: string }>).map((x) => [x.barcode, Number(x.reserved_qty)]));
    assert.equal(by['Q-FREE'], 0, 'متاح: لا حجز');
    assert.equal(by['Q-FULL'], 100, 'محجوز بلا بند: كامل التوب');
    assert.equal(by['Q-PART'], 40, 'حجز جزئي: كمية البند فقط');
    assert.ok(Math.abs(by['Q-YARD'] - 9.144) < 1e-6, 'اليارد يُحوَّل للمتر');
    assert.equal(by['Q-OVER'], 100, 'لا يتجاوز كمية التوب');
    assert.equal(by['Q-KG'], 5, 'توب الوزن: بالكيلو');
    assert.equal(by['Q-DMG'], 0, 'المعيب ليس حجزاً');
    await app.close();
  } finally {
    setPoolOverrideForTests(null);
    await db.query('ROLLBACK');
    await db.end();
  }
});
