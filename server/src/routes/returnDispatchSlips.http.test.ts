import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('confirmed returns appear in dispatch slips as RETURN (void when cancelled), drafts do not', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'rs_' + randomUUID().replaceAll('-', '');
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

    const rollId = (await q(`INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,status,width_cm,gsm,lot_no) VALUES ($1,'RT-1',$2,$3,50,'AVAILABLE',150,200,'L7') RETURNING id`, [a, item, wh]))[0].id as string;
    const ret = (await q(`INSERT INTO return_invoices(company_id,return_no,return_type,customer_id,return_date,currency_code,status) VALUES ($1,'RTN-T1','SALES_RETURN',$2,current_date,'EGP','DRAFT') RETURNING id`, [a, cust]))[0].id as string;
    await q(`INSERT INTO return_invoice_lines(company_id,return_invoice_id,fabric_roll_id,fabric_item_id,description,quantity,unit,unit_price,line_total) VALUES ($1,$2,$3,$4,'x',10,'meter',1,10)`, [a, ret, rollId, item]);
    await q(`INSERT INTO return_invoice_lines(company_id,return_invoice_id,description,quantity,unit,unit_price,line_total) VALUES ($1,$2,'بلا توب',1,'meter',1,1)`, [a, ret]);

    const { signAuthToken } = await import('../middleware/auth.js');
    const tok = signAuthToken({ sub: admin, companyId: a, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    await q(`UPDATE return_invoices SET status='CONFIRMED', posted_at=now() WHERE id=$1`, [ret]);
    const draftRet = (await q(`INSERT INTO return_invoices(company_id,return_no,return_type,customer_id,return_date,currency_code,status) VALUES ($1,'RTN-DRAFT','SALES_RETURN',$2,current_date,'EGP','DRAFT') RETURNING id`, [a, cust]))[0].id as string;
    const headers = { authorization: `Bearer ${tok}` };
    const list = (await app.inject({ method: 'GET', url: '/api/intake-dispatch-slips', headers })).json().data as Array<Record<string, unknown>>;
    const slip = list.find((s) => s.id === ret)!;
    assert.ok(slip, 'المرتجع المؤكد يظهر بالإرساليات');
    assert.equal(slip.slip_type, 'RETURN');
    assert.equal(slip.slip_no, 'RTN-T1');
    assert.equal(slip.operation_status, 'COMPLETED');
    assert.equal(slip.supplier_name, 'عميل');
    assert.equal(slip.warehouse_name, 'مخزن');
    assert.equal(Number(slip.line_count), 2);
    assert.ok(!list.some((s) => s.id === draftRet), 'المسودة لا تظهر');
    const det = (await app.inject({ method: 'GET', url: `/api/intake-dispatch-slips/${ret}`, headers })).json().data as { slip: Record<string, unknown>; lines: Array<Record<string, unknown>> };
    assert.equal(det.slip.slip_type, 'RETURN');
    const withRoll = det.lines.find((l) => l.barcode === 'RT-1')!;
    assert.equal(withRoll.item_name, 'فرو');
    assert.equal(Number(withRoll.length_m), 10);
    assert.ok(det.lines.some((l) => l.barcode === '' && l.item_name === 'بلا توب'));
    await q(`UPDATE return_invoices SET status='CANCELLED' WHERE id=$1`, [ret]);
    const after = (await app.inject({ method: 'GET', url: '/api/intake-dispatch-slips', headers })).json().data as Array<Record<string, unknown>>;
    assert.equal(after.find((s) => s.id === ret)!.operation_status, 'VOID', 'المرتجع الملغى = إرسالية ملغاة');
    await app.close();
  } finally {
    setPoolOverrideForTests(null);
    await db.query('ROLLBACK');
    await db.end();
  }
});
