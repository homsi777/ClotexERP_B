import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/**
 * تزامن حقيقي: اتصالان/معاملتان منفصلتان (COMMIT فعلي) على نفس التوب في نفس اللحظة.
 * المطلوب: ينجح أحدهما فقط، والآخر يفشل برسالة واضحة، بلا صفوف/حركات جزئية.
 * يُنشأ مخطط مؤقت ويُسقط في النهاية (قاعدة الاختبار المحلية فقط).
 */
test('stock reservation concurrency: exactly one of two simultaneous claims wins', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const schema = 'cc_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  const mk = async () => { const c = new pg.Client({ connectionString: url.href }); await c.connect(); await c.query(`SET search_path TO ${schema},public`); return c; };
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.query(`SET search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await admin.query(await readFile(new URL(f, dir), 'utf8'));
    const svc = await import('./stockReservationService.js');
    const { createDraftSalesInvoiceForRolls } = await import('./draftSaleFromRollsService.js');
    const q = async (s: string, p: unknown[] = []) => (await admin.query(s, p)).rows;
    const co = randomUUID(), u1 = randomUUID(), u2 = randomUUID(), cust = randomUUID(), wh = randomUUID(), item = randomUUID();
    await q("INSERT INTO companies(id,code,name,default_currency_code) VALUES ($1,'T1','تركيا','TRY')", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,full_name) VALUES ($1,$3,'u1','x','warehouse','أ'),($2,$3,'u2','x','warehouse','ب')", [u1, u2, co]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل')", [cust, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W','مستودع')", [wh, co]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'D1','POPLIN')", [item, co]);
    const roll = async (bc: string) => (await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,status) VALUES ($1,$2,$3,$4,50,'AVAILABLE') RETURNING id", [co, bc, item, wh]))[0].id as string;

    const inTx = async <T>(fn: (c: pg.PoolClient) => Promise<T>) => {
      const c = await mk();
      try { await c.query('BEGIN'); const r = await fn(c as unknown as pg.PoolClient); await c.query('COMMIT'); return r; }
      catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; }
      finally { await c.end(); }
    };
    const settle = async (a: Promise<unknown>, b: Promise<unknown>) => Promise.allSettled([a, b]);

    // A) مستخدمان يحجزان نفس التوب معاً — 20 جولة
    for (let i = 0; i < 20; i++) {
      const r1 = await roll(`A${i}`);
      const [x, y] = await settle(
        inTx((c) => svc.createReservation(c, co, u1, { customerId: cust, rollIds: [r1], confirm: true, allowOverOrder: false })),
        inTx((c) => svc.createReservation(c, co, u2, { customerId: cust, rollIds: [r1], confirm: true, allowOverOrder: false })));
      const ok = [x, y].filter((r) => r.status === 'fulfilled').length;
      assert.equal(ok, 1, `الجولة ${i}: يجب أن ينجح حجز واحد فقط`);
      const bad = [x, y].find((r) => r.status === 'rejected') as PromiseRejectedResult;
      assert.match(String(bad.reason?.message), /محجوز|غير متاح|مرجع آخر/, 'رسالة واضحة للخاسر');
      assert.equal((await q("SELECT count(*)::int n FROM inventory_roll_reservations WHERE roll_id=$1 AND released_at IS NULL", [r1]))[0].n, 1);
      assert.equal((await q("SELECT count(*)::int n FROM stock_reservation_rolls WHERE roll_id=$1 AND removed_at IS NULL", [r1]))[0].n, 1, 'لا صف توب جزئي');
      assert.equal((await q("SELECT count(*)::int n FROM stock_reservations sr WHERE NOT EXISTS (SELECT 1 FROM stock_reservation_rolls x WHERE x.reservation_id=sr.id)"))[0].n, 0, 'لا ترويسة بلا أتواب');
      assert.equal((await q("SELECT count(*)::int n FROM inventory_movements WHERE roll_id=$1 AND movement_type='SALE'", [r1]))[0].n, 0);
    }

    // B) بيع (مسودة بيع حاجزة) أثناء حجز نفس التوب من مستخدم آخر — 20 جولة
    for (let i = 0; i < 20; i++) {
      const r1 = await roll(`B${i}`);
      const [x, y] = await settle(
        inTx((c) => svc.createReservation(c, co, u1, { customerId: cust, rollIds: [r1], confirm: true, allowOverOrder: false })),
        inTx((c) => createDraftSalesInvoiceForRolls(c, co, u2, { customerId: cust, rolls: [{ rollId: r1 }], notes: 'بيع متزامن' })));
      assert.equal([x, y].filter((r) => r.status === 'fulfilled').length, 1, `الجولة ${i}: ينجح أحدهما فقط`);
      const bad = [x, y].find((r) => r.status === 'rejected') as PromiseRejectedResult;
      assert.ok(String(bad.reason?.message).length > 3);
      assert.equal((await q("SELECT count(*)::int n FROM inventory_roll_reservations WHERE roll_id=$1 AND released_at IS NULL", [r1]))[0].n, 1);
    }
    assert.equal((await q("SELECT count(*)::int n FROM sales_invoices si WHERE NOT EXISTS (SELECT 1 FROM sales_invoice_lines l WHERE l.invoice_id=si.id)"))[0].n, 0, 'لا فاتورة بلا سطور');
    // C) عدّاد: أرقام الحجز فريدة تحت التزامن
    assert.equal((await q("SELECT count(*)::int n FROM (SELECT reservation_no FROM stock_reservations GROUP BY 1 HAVING count(*)>1) d"))[0].n, 0);
  } finally {
    await admin.query('SET search_path TO public').catch(() => undefined);
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
    await admin.end();
  }
});
