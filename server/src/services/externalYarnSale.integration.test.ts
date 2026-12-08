import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('real yarn sale invoice to the manufacturer (stock out + GL) linked to a sell-then-buy manufacturing order', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'ys_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { createSalesInvoice, confirmSalesInvoice } = await import('./salesInvoiceService.js');
    const { createSellBuyOrder, linkSellBuyDoc, getSellBuyOrder } = await import('./externalSellBuyService.js');
    const client = db as unknown as import('pg').PoolClient;
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID(), user = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'YS','a')", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'u','x','admin',true)", [user, co]);
    await q("INSERT INTO currencies(code,name,symbol,is_active) VALUES ('USD','USD','$',true) ON CONFLICT (code) DO NOTHING");
    const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W','w') RETURNING id", [co]))[0].id;
    const sup = (await q("INSERT INTO suppliers(company_id,code,name,is_processing_party) VALUES ($1,'S1','مصنع نسيج',true) RETURNING id", [co]))[0].id;
    const cust = (await q("INSERT INTO customers(company_id,code,name) VALUES ($1,'C1','مصنع نسيج (كعميل)') RETURNING id", [co]))[0].id;
    const yarnItem = (await q("INSERT INTO fabric_items(company_id,internal_code,name,unit) VALUES ($1,'Y1','خيط 30/1','kg') RETURNING id", [co]))[0].id;
    const lot = (await q("INSERT INTO yarn_lots(company_id,barcode,item_id,warehouse_id,weight_kg,unit_cost,currency_code) VALUES ($1,'1000001',$2,$3,100,5,'USD') RETURNING id", [co, yarnItem, wh]))[0].id;

    // بيع 60 كغ خيط لجهة التصنيع بفاتورة بيع فعلية (مؤكدة): يخرج من المخزون ويُقيّد على حساب الجهة
    const inv = await createSalesInvoice(client, co, user, {
      invoiceNo: 'FB-YS1', invoiceDate: '2026-12-08', customerId: cust, warehouseId: wh, currencyCode: 'USD',
      subtotal: 360, totalAmount: 360, remainingAmount: 360, paidAmount: 0, paymentStatus: 'unpaid', confirm: true,
      lines: [{ yarnLotId: lot, commodityType: 'YARN', fabricItemId: yarnItem, warehouseId: wh, description: 'خيط 30/1', quantity: 60, unit: 'kg', unitPrice: 6, lineTotal: 360 }],
    });
    if ((await q('SELECT document_status FROM sales_invoices WHERE id=$1', [inv.id]))[0].document_status !== 'CONFIRMED') await confirmSalesInvoice(client, co, user, inv.id);
    assert.equal((await q('SELECT document_status FROM sales_invoices WHERE id=$1', [inv.id]))[0].document_status, 'CONFIRMED');
    assert.equal(Number((await q('SELECT weight_kg FROM yarn_lots WHERE id=$1', [lot]))[0].weight_kg), 40, 'الخيط خرج فعلياً من المخزون');
    assert.ok((await q("SELECT 1 FROM journal_entries WHERE source_type='SALES_INVOICE' AND source_id=$1", [inv.id])).length > 0, 'قيد البيع على حساب الجهة');
    const ar = await q(`SELECT sum(l.debit-l.credit)::float AS bal FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.source_id=$1 AND l.party_type='CUSTOMER' AND l.party_id=$2`, [inv.id, cust]);
    assert.equal(ar[0].bal, 360, 'قيمة المواد مسجّلة مديناً على حساب جهة التصنيع');

    // ربط الفاتورة بأمر التصنيع (بالرقم) ثم فاتورة شراء الناتج
    const order = await createSellBuyOrder(client, co, user, { supplierId: sup, processKind: 'WEAVING' });
    await linkSellBuyDoc(client, co, user, order.id, { docType: 'SALES', invoiceNo: inv.invoiceNo });
    const pi = (await q("INSERT INTO purchase_invoices(company_id,invoice_no,supplier_id,total_amount,document_status) VALUES ($1,'FS-YS1',$2,900,'CONFIRMED') RETURNING id", [co, sup]))[0].id;
    const outItem = (await q("INSERT INTO fabric_items(company_id,internal_code,name,unit) VALUES ($1,'F1','سنجل','meter') RETURNING id", [co]))[0].id;
    await q("INSERT INTO purchase_invoice_lines(company_id,invoice_id,line_no,fabric_item_id,description,quantity,unit,unit_cost,line_total) VALUES ($1,$2,1,$3,'سنجل',300,'meter',3,900)", [co, pi, outItem]);
    await linkSellBuyDoc(client, co, user, order.id, { docType: 'PURCHASE', invoiceNo: 'FS-YS1' });
    const rolls = JSON.stringify(await q('SELECT id, unit_cost FROM fabric_rolls ORDER BY id'));
    const o = await getSellBuyOrder(client, co, order.id);
    assert.deepEqual(o.sold.map((x) => [x.name, x.is_yarn, x.qty, x.amount]), [['خيط 30/1', true, 60, 360]]);
    assert.deepEqual([o.totals.soldQty, o.totals.soldAmount, o.totals.boughtQty, o.totals.boughtAmount], [60, 360, 300, 900]);
    assert.equal(JSON.stringify(await q('SELECT id, unit_cost FROM fabric_rolls ORDER BY id')), rolls, 'الربط لا يغيّر التكلفة');
    await assert.rejects(linkSellBuyDoc(client, co, user, order.id, { docType: 'SALES', invoiceNo: 'NOPE' }), /غير موجودة/);
    await db.query('ROLLBACK');
  } finally { await db.query('ROLLBACK').catch(() => undefined); await db.end(); }
});
