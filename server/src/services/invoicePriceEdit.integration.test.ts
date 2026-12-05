import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('invoice price edit: totals, USD equivalents, GL (AR/revenue, inventory/AP), balances and statements follow; quantity and stock untouched', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
  await db.connect();
  const stm = await import('./partyStatementService.js');
  try {
    await db.query('BEGIN');
    const schema = 'pe_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    stm.__setStatementDbForTests(db as never);
    const client = db as unknown as import('pg').PoolClient;
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const { createSalesInvoice, confirmSalesInvoice } = await import('./salesInvoiceService.js');
    const { createPurchaseInvoice, confirmPurchaseInvoice } = await import('./purchaseInvoiceService.js');
    const { previewInvoicePriceEdit, applyInvoicePriceEdit } = await import('./invoicePriceEditService.js');

    const company = randomUUID(), user = randomUUID(), cust = randomUUID(), sup = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'PE','pe')", [company]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role) VALUES ($1,$2,'u','x','admin')", [user, company]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل')", [cust, company]);
    await q("INSERT INTO suppliers(id,company_id,code,name) VALUES ($1,$2,'S1','مورد')", [sup, company]);
    const wh = randomUUID(), item = randomUUID(), roll = randomUUID();
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W1','مخزن')", [wh, company]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'I1','قماش')", [item, company]);
    await q("INSERT INTO fabric_rolls(id,company_id,barcode,item_id,warehouse_id,length_m,unit_cost,currency_code,status) VALUES ($1,$2,'R1',$3,$4,100,5,'USD','AVAILABLE')", [roll, company, item, wh]);

    // ───── فاتورة بيع مؤكدة بالجنيه بلا سعر صرف (10 م × 100 = 1000) ─────
    const line = { fabricRollId: roll, fabricItemId: item, description: 'قماش', quantity: 10, unit: 'meter', unitPrice: 100, lineDiscount: 0, lineTax: 0, lineTotal: 1000 };
    const sale = await createSalesInvoice(client, company, user, {
      invoiceNo: 'x', invoiceDate: '2026-11-10', customerId: cust, currencyCode: 'EGP', convertToUsd: false,
      subtotal: 1000, discountTotal: 0, taxTotal: 0, totalAmount: 1000, paidAmount: 0, remainingAmount: 1000, lines: [line], confirm: false,
    });
    await confirmSalesInvoice(client, company, user, sale.id);
    const sLine = (await q('SELECT id FROM sales_invoice_lines WHERE invoice_id=$1', [sale.id]))[0].id as string;
    const rollBefore = (await q('SELECT status, length_m::float AS l FROM fabric_rolls WHERE id=$1', [roll]))[0];
    const movBefore = Number((await q('SELECT count(*)::int AS n FROM inventory_movements WHERE company_id=$1', [company]))[0].n);

    // معاينة: لا كتابة، وتُظهر الفرق ورصيد الطرف قبل/بعد
    const dry = await previewInvoicePriceEdit(client, company, 'SALES', sale.id, [{ lineId: sLine, unitPrice: 120 }]);
    assert.equal(dry.totals.oldTotal, 1000); assert.equal(dry.totals.newTotal, 1200); assert.equal(dry.totals.diff, 200);
    assert.deepEqual([dry.balance.before, dry.balance.after, dry.balance.currency], [1000, 1200, 'EGP']);
    assert.equal(Number((await q('SELECT unit_price::float AS p FROM sales_invoice_lines WHERE id=$1', [sLine]))[0].p), 100, 'المعاينة لا تكتب');

    // تطبيق
    const applied = await applyInvoicePriceEdit(client, company, user, 'SALES', sale.id, [{ lineId: sLine, unitPrice: 120 }], 'تصحيح سعر');
    assert.equal(applied.totals.newTotal, 1200);
    const inv = (await q('SELECT subtotal::float s, total_amount::float t, remaining_amount::float r, payment_status ps FROM sales_invoices WHERE id=$1', [sale.id]))[0];
    assert.deepEqual([inv.s, inv.t, inv.r, inv.ps], [1200, 1200, 1200, 'unpaid']);
    const ln = (await q('SELECT unit_price::float p, line_total::float t, quantity::float qty, metadata FROM sales_invoice_lines WHERE id=$1', [sLine]))[0];
    assert.deepEqual([ln.p, ln.t, ln.qty], [120, 1200, 10], 'السعر وإجمالي البند فقط؛ الكمية ثابتة');
    assert.equal(ln.metadata.priceEdits[0].from, 100); assert.equal(ln.metadata.priceEdits[0].to, 120);
    // القيد: الذمم والإيراد بالجنيه صارا 1200 ومتوازنان؛ تكلفة المخزون (دولار) لم تتغير
    const gl = await q(`SELECT jl.currency_code c, SUM(jl.debit)::float d, SUM(jl.credit)::float cr FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id WHERE je.source_type='SALES_INVOICE' AND je.source_id=$1 GROUP BY 1`, [sale.id]);
    const byC = Object.fromEntries(gl.map((g) => [g.c, g]));
    assert.deepEqual([byC.EGP.d, byC.EGP.cr], [1200, 1200]);
    assert.deepEqual([byC.USD.d, byC.USD.cr], [50, 50]);
    // لا مساس بالمخزون
    const rollAfter = (await q('SELECT status, length_m::float AS l FROM fabric_rolls WHERE id=$1', [roll]))[0];
    assert.deepEqual(rollAfter, rollBefore);
    assert.equal(Number((await q('SELECT count(*)::int AS n FROM inventory_movements WHERE company_id=$1', [company]))[0].n), movBefore, 'لا حركات مخزون جديدة');
    // كشف العميل يتبع: 1200
    const st = await stm.getCustomerStatement(company, cust, { currency: 'EGP' });
    assert.equal(st.totals.closingBalance, 1200);
    // سجل النشاط
    const log = await q("SELECT description, amount::float a FROM party_activity_logs WHERE party_id=$1 AND activity_type='PRICE_EDIT'", [cust]);
    assert.equal(log.length, 1); assert.equal(log[0].a, 200); assert.match(log[0].description, /100→120/);

    // لا يمكن خفض الإجمالي دون المسدَّد
    await q("UPDATE sales_invoices SET paid_amount=1100, remaining_amount=100 WHERE id=$1", [sale.id]);
    await assert.rejects(() => applyInvoicePriceEdit(client, company, user, 'SALES', sale.id, [{ lineId: sLine, unitPrice: 50 }]), /أقل من المبلغ المسدَّد/);
    await q("UPDATE sales_invoices SET paid_amount=0, remaining_amount=1200 WHERE id=$1", [sale.id]);
    // لا تغيير = خطأ؛ سعر سالب = خطأ
    await assert.rejects(() => applyInvoicePriceEdit(client, company, user, 'SALES', sale.id, [{ lineId: sLine, unitPrice: 120 }]), /لا تغيير/);
    await assert.rejects(() => previewInvoicePriceEdit(client, company, 'SALES', sale.id, [{ lineId: sLine, unitPrice: -1 }]), /غير سالب/);

    // ───── فاتورة شراء مؤكدة بالجنيه (5 × 100 = 500) ─────
    const pur = await createPurchaseInvoice(client, company, user, {
      invoiceNo: 'x', invoiceDate: '2026-11-12', supplierId: sup, currencyCode: 'EGP', convertToUsd: false,
      subtotal: 500, discountTotal: 0, taxTotal: 0, totalAmount: 500, paidAmount: 0, remainingAmount: 500,
      lines: [{ ...line, quantity: 5, unitPrice: 100, lineTotal: 500 }], confirm: false,
    } as never);
    await confirmPurchaseInvoice(client, company, user, pur.id);
    const pLine = (await q('SELECT id FROM purchase_invoice_lines WHERE invoice_id=$1', [pur.id]))[0].id as string;
    const pApplied = await applyInvoicePriceEdit(client, company, user, 'PURCHASE', pur.id, [{ lineId: pLine, unitPrice: 90 }]);
    assert.equal(pApplied.totals.newTotal, 450); assert.equal(pApplied.balance.side, 'مستحق للمورد');
    assert.deepEqual([pApplied.balance.before, pApplied.balance.after], [500, 450]);
    const pgl = await q(`SELECT SUM(jl.debit)::float d, SUM(jl.credit)::float c FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id WHERE je.source_type='PURCHASE_INVOICE' AND je.source_id=$1`, [pur.id]);
    assert.deepEqual([pgl[0].d, pgl[0].c], [450, 450], 'مخزون/ذمة المورد معدّلان ومتوازنان');
    const pst = await stm.getSupplierStatement(company, sup, { currency: 'EGP' });
    assert.equal(pst.totals.closingBalance, 450);
    assert.equal(Number((await q('SELECT quantity::float q FROM purchase_invoice_lines WHERE id=$1', [pLine]))[0].q), 5, 'الكمية ثابتة');
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
