import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** مرتجع عملية إدخال الخامة: خياران — ربط بفاتورة بيع أصلية (سعر موروث وحد المباع، بلا مخزون مكرر) أو فاتورة خارجية. */
test('intake return: linked to original sales invoice or external invoice', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'ir_' + randomUUID().replaceAll('-', '');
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

    const co = randomUUID(), adm = randomUUID(), wh = randomUUID(), itA = randomUUID(), itB = randomUUID(), cu = randomUUID(), cu2 = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [adm, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W1','الرئيسي')", [wh, co]);
    await q("INSERT INTO fabric_items(id,company_id,name,internal_code,is_active) VALUES ($1,$3,'خامة أ','A1',true),($2,$3,'خامة ب','B1',true)", [itA, itB, co]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$3,'C1','عميل'),($2,$3,'C2','عميل آخر')", [cu, cu2, co]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const token = signAuthToken({ sub: adm, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const call = (method: 'GET' | 'POST', path: string, payload?: unknown) => app.inject({ method, url: path, headers: { authorization: `Bearer ${token}` }, payload: payload as never });

    // فاتورة بيع مؤكدة: 100م من الخامة أ بسعر 8 + 30م من الخامة ب بسعر 5
    const inv = (await q(
      `INSERT INTO sales_invoices(company_id,invoice_no,customer_id,currency_code,subtotal,total_amount,remaining_amount,document_status,confirmed_at)
       VALUES ($1,'SI-100',$2,'USD',950,950,950,'CONFIRMED',now()) RETURNING id`, [co, cu]))[0].id as string;
    const lnA = (await q(
      `INSERT INTO sales_invoice_lines(company_id,invoice_id,line_no,fabric_item_id,description,quantity,unit,unit_price,line_total) VALUES ($1,$2,1,$3,'خامة أ',100,'meter',8,800) RETURNING id`, [co, inv, itA]))[0].id as string;
    await q(`INSERT INTO sales_invoice_lines(company_id,invoice_id,line_no,fabric_item_id,description,quantity,unit,unit_price,line_total) VALUES ($1,$2,2,$3,'خامة ب',30,'meter',5,150)`, [co, inv, itB]);

    const newOp = async (extra: Record<string, unknown>) => {
      const r = await call('POST', '/api/intake-operations', { warehouseId: wh, actionType: 'RETURN', customerId: cu, ...extra });
      return r;
    };
    const addRoll = async (op: string, item: string, barcode: string, len: number) => {
      await q(`INSERT INTO fabric_rolls(company_id,item_id,warehouse_id,barcode,length_m,width_cm,gsm,status,intake_operation_id) VALUES ($1,$2,$3,$4,$5,150,200,'AVAILABLE',$6)`, [co, item, wh, barcode, len, op]);
    };

    // رفض: فاتورة وخارجي معاً، فاتورة عميل آخر
    assert.equal((await newOp({ originalSalesInvoiceId: inv, externalInvoiceNo: 'X1' })).statusCode, 400);
    assert.equal((await newOp({ customerId: cu2, originalSalesInvoiceId: inv })).statusCode, 400);

    // مرتبط: 60م + 25م من الخامة أ، و10م من الخامة ب
    const opL = await newOp({ originalSalesInvoiceId: inv });
    assert.equal(opL.statusCode, 201, opL.body);
    const opLId = opL.json().data.id as string;
    await addRoll(opLId, itA, '0009001', 60); await addRoll(opLId, itA, '0009002', 25); await addRoll(opLId, itB, '0009003', 10);
    const fin = await call('POST', `/api/intake-operations/${opLId}/finalize`, {});
    assert.equal(fin.statusCode, 200, fin.body);
    const rid = fin.json().data.returnInvoice.id as string;
    const head = (await q('SELECT * FROM return_invoices WHERE id=$1', [rid]))[0];
    assert.equal(head.original_sales_invoice_id, inv);
    assert.equal(head.original_invoice_no, 'SI-100');
    assert.equal(Number(head.total_amount), 85 * 8 + 10 * 5);
    assert.equal(Number(head.total_amount_usd), 85 * 8 + 10 * 5);
    const lines = await q('SELECT * FROM return_invoice_lines WHERE return_invoice_id=$1 ORDER BY quantity DESC', [rid]);
    assert.equal(lines.length, 3);
    assert.ok(lines.every((l) => l.fabric_roll_id === null), 'لا ربط بتوب قديم كي لا يتضاعف المخزون');
    assert.ok(lines.every((l) => l.original_sales_invoice_line_id !== null));
    assert.equal(Number(lines[0].unit_price), 8);

    // تجاوز المباع: 50م إضافية من الخامة أ (المتاح 100 - 85 لم يُؤكَّد بعد، فالمتاح 100 كاملة لأن المرتجع مسودة) → نرفع بـ 120م
    const opX = await newOp({ originalSalesInvoiceId: inv });
    const opXId = opX.json().data.id as string;
    await addRoll(opXId, itA, '0009011', 120);
    const bad = await call('POST', `/api/intake-operations/${opXId}/finalize`, {});
    assert.equal(bad.statusCode, 400, bad.body);
    assert.match(bad.json().message ?? bad.body, /الفاتورة الأصلية|كمية/);

    // خارجي: رقم مرجعي بلا ربط
    const opE = await newOp({ externalInvoiceNo: 'EXT-77' });
    assert.equal(opE.statusCode, 201, opE.body);
    const opEId = opE.json().data.id as string;
    await addRoll(opEId, itA, '0009021', 40);
    const finE = await call('POST', `/api/intake-operations/${opEId}/finalize`, {});
    assert.equal(finE.statusCode, 200, finE.body);
    const headE = (await q('SELECT * FROM return_invoices WHERE id=$1', [finE.json().data.returnInvoice.id]))[0];
    assert.equal(headE.original_sales_invoice_id, null);
    assert.equal(headE.original_invoice_no, 'EXT-77');

    // بلا اختيار (السلوك السابق): يبقى يعمل كفاتورة خارجية بمرجع العملية
    const opN = await newOp({});
    assert.equal(opN.statusCode, 201, opN.body);
    const opNId = opN.json().data.id as string;
    await addRoll(opNId, itA, '0009031', 5);
    const finN = await call('POST', `/api/intake-operations/${opNId}/finalize`, {});
    assert.equal(finN.statusCode, 200, finN.body);
    setPoolOverrideForTests(null);
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
