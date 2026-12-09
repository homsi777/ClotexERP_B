import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('reservation invoice: unpriced added roll blocks confirm; void refused after later movement or confirmed return', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'sv_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const svc = await import('./stockReservationService.js');
    const { confirmSalesInvoice, voidSalesInvoice } = await import('./salesInvoiceService.js');
    const client = db as unknown as import('pg').PoolClient;
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID(), wk = randomUUID(), acc = randomUUID(), cust = randomUUID(), wh = randomUUID(), item = randomUUID();
    await q("INSERT INTO companies(id,code,name,default_currency_code) VALUES ($1,'T2','تركيا','TRY')", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,full_name) VALUES ($1,$3,'wk','x','warehouse','موظف مخزن'),($2,$3,'ac','x','accountant','محاسب')", [wk, acc, co]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل أ')", [cust, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W','مستودع')", [wh, co]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'D1','POPLIN')", [item, co]);
    const roll = async (bc: string) => (await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,status) VALUES ($1,$2,$3,$4,50,'AVAILABLE') RETURNING id", [co, bc, item, wh]))[0].id as string;
    const status = async (id: string) => (await q('SELECT status FROM fabric_rolls WHERE id=$1', [id]))[0].status as string;
    const priceAll = async (invoiceId: string, p = 10) => {
      await q('UPDATE sales_invoice_lines SET unit_price=$2,line_total=quantity*$2 WHERE invoice_id=$1', [invoiceId, p]);
      await q('UPDATE sales_invoices SET subtotal=(SELECT SUM(line_total) FROM sales_invoice_lines WHERE invoice_id=$1),total_amount=(SELECT SUM(line_total) FROM sales_invoice_lines WHERE invoice_id=$1),remaining_amount=(SELECT SUM(line_total) FROM sales_invoice_lines WHERE invoice_id=$1) WHERE id=$1', [invoiceId]);
    };
    const [a, b, c] = [await roll('V1'), await roll('V2'), await roll('V3')];

    // ── التسعير: توب أُضيف بعد الإرجاع يبقى بسعر صفر ولا يُعتمد ──
    const r = await svc.createReservation(client, co, wk, { customerId: cust, rollIds: [a, b], confirm: true, allowOverOrder: false });
    const s1 = await svc.sendToAccounting(client, co, wk, r.id);
    await priceAll(s1.invoiceId!);
    await svc.sendBackToWarehouse(client, co, acc, r.id, 'تعديل');
    await svc.addRolls(client, co, wk, r.id, [c]);
    await svc.sendToAccounting(client, co, wk, r.id);
    const zero = (await q('SELECT unit_price::float p FROM sales_invoice_lines WHERE invoice_id=$1 AND fabric_roll_id=$2', [s1.invoiceId, c]))[0];
    assert.equal(zero.p, 0, 'السعر المقترح لا يتحول إلى سعر معتمد');
    await q('SAVEPOINT p1');
    await assert.rejects(confirmSalesInvoice(client, co, acc, s1.invoiceId!), /سعر/);
    await q('ROLLBACK TO SAVEPOINT p1');
    assert.equal(await status(c), 'RESERVED'); assert.equal(await status(a), 'RESERVED');
    assert.equal((await q('SELECT document_status s FROM sales_invoices WHERE id=$1', [s1.invoiceId]))[0].s, 'DRAFT');
    await priceAll(s1.invoiceId!);
    await confirmSalesInvoice(client, co, acc, s1.invoiceId!);
    for (const id of [a, b, c]) assert.equal(await status(id), 'SOLD');

    // ── إبطال بعد حركة لاحقة على توب: يُرفض كاملاً بلا أثر جزئي ──
    await q("UPDATE fabric_rolls SET status='DAMAGED' WHERE id=$1", [b]);
    await q('SAVEPOINT v1');
    const e1 = await voidSalesInvoice(client, co, acc, s1.invoiceId!).catch((e) => e);
    assert.equal(e1.code, 'INVALID_STATE');
    assert.match(String(e1.message), /V2/);
    await q('ROLLBACK TO SAVEPOINT v1');
    assert.equal((await q('SELECT document_status s FROM sales_invoices WHERE id=$1', [s1.invoiceId]))[0].s, 'CONFIRMED');
    assert.equal(await status(a), 'SOLD'); assert.equal(await status(b), 'DAMAGED');
    await q("UPDATE fabric_rolls SET status='SOLD' WHERE id=$1", [b]);

    // ── إبطال مع مرتجع مبيعات مؤكد: يُرفض ──
    await q("INSERT INTO return_invoices(company_id,return_no,return_type,status,original_sales_invoice_id,customer_id) VALUES ($1,'R-1','SALES_RETURN','CONFIRMED',$2,$3)", [co, s1.invoiceId, cust]).catch(async (e) => { throw new Error('seed return_invoices: ' + e.message); });
    await q('SAVEPOINT v2');
    const e2 = await voidSalesInvoice(client, co, acc, s1.invoiceId!).catch((e) => e);
    assert.equal(e2.code, 'INVALID_STATE');
    assert.match(String(e2.message), /مرتجع/);
    await q('ROLLBACK TO SAVEPOINT v2');
    assert.equal(await status(a), 'SOLD');

    // ── بلا عوائق: الإبطال ينجح ويعيد الأتواب للحجز ──
    await q("DELETE FROM return_invoices WHERE original_sales_invoice_id=$1", [s1.invoiceId]);
    await voidSalesInvoice(client, co, acc, s1.invoiceId!);
    for (const id of [a, b, c]) assert.equal(await status(id), 'RESERVED');

    // ── حجز أوردر قديم: تحويله إلى حجز مُدار بنفس الأتواب والأقفال وسطر الأوردر ──
    const o1 = await roll('O1'), o2 = await roll('O2');
    const order = (await q("INSERT INTO customer_orders(company_id,order_no,customer_id,status,created_by_user_id) VALUES ($1,'77',$2,'pending_supply',$3) RETURNING id", [co, cust, wk]))[0].id as string;
    const line = (await q("INSERT INTO customer_order_lines(company_id,order_id,line_no,material_name,length,unit_type) VALUES ($1,$2,1,'POPLIN',100,'meter') RETURNING id", [co, order]))[0].id as string;
    for (const id of [o1, o2]) {
      await q("INSERT INTO inventory_roll_reservations(company_id,roll_id,reference_type,reference_id,reference_no) VALUES ($1,$2,'CUSTOMER_ORDER_LINE',$3,'77')", [co, id, line]);
      await q("UPDATE fabric_rolls SET status='RESERVED' WHERE id=$1", [id]);
    }
    const ad = await svc.adoptOrderHolds(client, co, wk, order);
    assert.equal((await q("SELECT count(*)::int n FROM inventory_roll_reservations WHERE reference_type='STOCK_RESERVATION' AND reference_id=$1 AND released_at IS NULL", [ad.id]))[0].n, 2);
    assert.equal((await q("SELECT count(*)::int n FROM inventory_roll_reservations WHERE reference_type='CUSTOMER_ORDER_LINE' AND released_at IS NULL"))[0].n, 0);
    assert.equal((await q('SELECT count(*)::int n FROM stock_reservation_rolls WHERE reservation_id=$1 AND order_line_id=$2', [ad.id, line]))[0].n, 2);
    for (const id of [o1, o2]) assert.equal(await status(id), 'RESERVED');
    await assert.rejects(svc.adoptOrderHolds(client, co, wk, order), /لا أتواب محجوزة/, 'لا تحويل مكرر');
    await svc.removeRolls(client, co, wk, ad.id, [o2]);
    assert.equal(await status(o2), 'AVAILABLE', 'صار الحجز قابلاً للتعديل من شاشة الحجوزات');
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
