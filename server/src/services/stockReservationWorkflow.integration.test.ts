import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('stock reservation workflow: send to accounting, one linked draft, rolls stay reserved, send-back/resend, partial & full sale, notifications', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'sw_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const svc = await import('./stockReservationService.js');
    const { createDraftSalesInvoiceForRolls } = await import('./draftSaleFromRollsService.js');
    const { confirmSalesInvoice } = await import('./salesInvoiceService.js');
    const client = db as unknown as import('pg').PoolClient;
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID(), wk = randomUUID(), acc = randomUUID(), cust = randomUUID(), wh = randomUUID(), item = randomUUID();
    await q("INSERT INTO companies(id,code,name,default_currency_code) VALUES ($1,'T1','تركيا','TRY')", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,full_name) VALUES ($1,$3,'wk','x','warehouse','موظف مخزن'),($2,$3,'ac','x','accountant','محاسب')", [wk, acc, co]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل أ')", [cust, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W','مستودع')", [wh, co]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'D1','POPLIN')", [item, co]);
    const roll = async (bc: string) => (await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,status) VALUES ($1,$2,$3,$4,50,'AVAILABLE') RETURNING id", [co, bc, item, wh]))[0].id as string;
    const [a, b, c] = [await roll('W1'), await roll('W2'), await roll('W3')];
    const status = async (id: string) => (await q('SELECT status FROM fabric_rolls WHERE id=$1', [id]))[0].status as string;
    const price = async (invoiceId: string) => {
      await q("UPDATE sales_invoice_lines SET unit_price=10,line_total=quantity*10 WHERE invoice_id=$1", [invoiceId]);
      await q("UPDATE sales_invoices SET subtotal=(SELECT SUM(line_total) FROM sales_invoice_lines WHERE invoice_id=$1),total_amount=(SELECT SUM(line_total) FROM sales_invoice_lines WHERE invoice_id=$1),remaining_amount=(SELECT SUM(line_total) FROM sales_invoice_lines WHERE invoice_id=$1) WHERE id=$1", [invoiceId]);
    };

    const r = await svc.createReservation(client, co, wk, { customerId: cust, rollIds: [a, b, c], confirm: true, allowOverOrder: false });
    // قبل الإرسال لا تظهر في طابور المحاسب ولا إشعار له
    assert.equal((await svc.listReservations(client, co, { statuses: ['PENDING_PRICING', 'IN_PROCESS'] })).items.length, 0);
    assert.equal((await svc.listNotifications(client, co, acc, true)).items.length, 0);

    // 12) الإرسال: مسودة واحدة مرتبطة، الأتواب تبقى محجوزة، إشعار للمحاسب
    const s1 = await svc.sendToAccounting(client, co, wk, r.id);
    assert.ok(s1.invoiceId);
    for (const id of [a, b, c]) assert.equal(await status(id), 'RESERVED');
    const again = await svc.sendToAccounting(client, co, wk, r.id).catch((e) => e);
    assert.match(String(again.message), /هذه الحالة/, 'لا إرسال مكرر');
    assert.equal((await q("SELECT count(*)::int n FROM sales_invoices WHERE stock_reservation_id=$1", [r.id]))[0].n, 1);
    assert.equal((await svc.listReservations(client, co, { pendingAccounting: true })).items[0].status, 'PENDING_PRICING');
    const n1 = await svc.listNotifications(client, co, acc, true);
    assert.equal(n1.unread, 1);
    assert.equal((await svc.listNotifications(client, co, wk, false)).items.length, 0, 'إشعار المحاسبة لا يصل للمخزن');
    await svc.markNotificationRead(client, co, acc, n1.items[0].id);
    assert.equal((await svc.listNotifications(client, co, acc, true)).unread, 0);

    // 10/15) أثناء التسعير: منع تعديل المخزن، ومنع بيع التوب في فاتورة مستقلة، والحجز مستمر
    await assert.rejects(svc.removeRolls(client, co, wk, r.id, [a]), /هذه الحالة/);
    await q('SAVEPOINT x');
    await assert.rejects(createDraftSalesInvoiceForRolls(client, co, acc, { customerId: cust, rolls: [{ rollId: a }], notes: 'x' }), /غير متاح/);
    await q('ROLLBACK TO SAVEPOINT x');
    await svc.startProcessing(client, co, acc, r.id);
    assert.equal((await svc.getReservationDetail(client, co, r.id)).header.status, 'IN_PROCESS');
    await svc.addNote(client, co, acc, r.id, 'السعر بانتظار موافقة المدير');

    // 14) إعادة للمخزن: الأتواب محجوزة، المسودة المرتبطة تُفك، إشعار لموظف المخزن
    await svc.sendBackToWarehouse(client, co, acc, r.id, 'الكمية ناقصة توب');
    for (const id of [a, b, c]) assert.equal(await status(id), 'RESERVED');
    let det = await svc.getReservationDetail(client, co, r.id, { events: true });
    assert.equal(det.header.status, 'RETURNED');
    assert.equal(det.header.invoiceId, null);
    assert.equal((await q('SELECT count(*)::int n FROM sales_invoices WHERE id=$1', [s1.invoiceId]))[0].n, 0);
    assert.ok(det.notes.some((n: any) => /الكمية ناقصة/.test(n.body)));
    assert.equal((await svc.listNotifications(client, co, wk, false)).items[0].kind, 'RETURNED');
    // المخزن يعدّل (يزيل توباً) ثم يعيد الإرسال
    await svc.removeRolls(client, co, wk, r.id, [c]);
    assert.equal(await status(c), 'AVAILABLE');
    const s2 = await svc.sendToAccounting(client, co, wk, r.id);
    assert.equal((await q('SELECT count(*)::int n FROM sales_invoice_lines WHERE invoice_id=$1', [s2.invoiceId]))[0].n, 2);

    // 17) بيع جزئي: اعتماد الفاتورة لتوب واحد فقط يُبقي الآخر محجوزاً
    await q('DELETE FROM sales_invoice_lines WHERE invoice_id=$1 AND fabric_roll_id=$2', [s2.invoiceId, b]);
    await price(s2.invoiceId!);
    await confirmSalesInvoice(client, co, acc, s2.invoiceId!);
    assert.equal(await status(a), 'SOLD');
    assert.equal(await status(b), 'RESERVED', 'التوب غير المباع يبقى محجوزاً');
    det = await svc.getReservationDetail(client, co, r.id, { events: true });
    assert.equal(det.header.status, 'PARTIALLY_SOLD');
    assert.equal(det.rolls.find((x) => x.barcode === 'W1')!.sold, true);
    assert.ok(det.events!.some((e: any) => e.event_type === 'INVOICE_APPROVED'));
    assert.equal((await svc.listNotifications(client, co, wk, false)).items[0].kind, 'SOLD');
    // 19) لا خصم مكرر: توب واحد مباع = حركة بيع واحدة
    assert.equal((await q("SELECT count(*)::int n FROM inventory_movements WHERE roll_id=$1 AND movement_type='SALE'", [a]))[0].n, 1);

    // 16) إرسال المتبقي ثم اعتماد → محول بالكامل
    const s3 = await svc.sendToAccounting(client, co, wk, r.id);
    assert.notEqual(s3.invoiceId, s2.invoiceId);
    await price(s3.invoiceId!);
    await confirmSalesInvoice(client, co, acc, s3.invoiceId!);
    assert.equal(await status(b), 'SOLD');
    det = await svc.getReservationDetail(client, co, r.id);
    assert.equal(det.header.status, 'SOLD');
    await assert.rejects(svc.cancelReservation(client, co, wk, r.id, 'x'), /منتهٍ/);
    // المبيع يُحتسب في الأوردر لا كمحجوز
    const fin = await svc.getInvoiceFinance(client, co, s3.invoiceId!);
    assert.equal(fin!.status, 'CONFIRMED');
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
