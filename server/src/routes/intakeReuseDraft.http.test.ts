import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** فتح عملية إدخال ثم إغلاقها بلا أتواب لا يستهلك رقماً جديداً: تُعاد تهيئة المسودة الفارغة لنفس المستخدم. */
test('intake operation: abandoned empty drafts are reused instead of burning numbers', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'iu_' + randomUUID().replaceAll('-', '');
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

    const co = randomUUID(), u1 = randomUUID(), u2 = randomUUID(), wh = randomUUID(), wh2 = randomUUID(), cu = randomUUID(), cu2 = randomUUID(), it = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$3,'u1','x','admin',true),($2,$3,'u2','x','admin',true)", [u1, u2, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$3,'W1','أ'),($2,$3,'W2','ب')", [wh, wh2, co]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$3,'C1','عميل'),($2,$3,'C2','عميل 2')", [cu, cu2, co]);
    await q("INSERT INTO fabric_items(id,company_id,name,internal_code,is_active) VALUES ($1,$2,'خامة','A1',true)", [it, co]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = (id: string, name: string) => signAuthToken({ sub: id, companyId: co, username: name, role: 'admin', permissions: [], isPlatformAdmin: false });
    const create = (token: string, body: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/intake-operations', headers: { authorization: `Bearer ${token}` }, payload: body as never });

    const first = await create(tok(u1, 'u1'), { warehouseId: wh, actionType: 'RETURN', customerId: cu });
    assert.equal(first.statusCode, 201, first.body);
    const op1 = first.json().data;

    // فتح وإغلاق دون أتواب ثم فتح من جديد (بخيارات مختلفة): نفس الرقم والصف، والخيارات الجديدة تُحفظ
    const again = await create(tok(u1, 'u1'), { warehouseId: wh2, actionType: 'RETURN', customerId: cu2, externalInvoiceNo: 'EXT-9' });
    assert.equal(again.statusCode, 201, again.body);
    assert.equal(again.json().data.id, op1.id);
    assert.equal(again.json().data.order_no, op1.order_no);
    assert.equal(again.json().data.warehouse_id, wh2);
    assert.equal(again.json().data.customer_id, cu2);
    assert.equal(again.json().data.external_invoice_no, 'EXT-9');

    // مستخدم آخر لا يعيد استخدام مسودة غيره
    const other = await create(tok(u2, 'u2'), { warehouseId: wh, actionType: 'RETURN', customerId: cu });
    assert.notEqual(other.json().data.id, op1.id);
    assert.notEqual(other.json().data.order_no, op1.order_no);

    // بعد إدخال توب فعلي لا تُعاد التهيئة؛ ويُنشأ رقم جديد
    await q("INSERT INTO fabric_rolls(company_id,item_id,warehouse_id,barcode,length_m,width_cm,gsm,status,intake_operation_id) VALUES ($1,$2,$3,'0001',10,150,200,'AVAILABLE',$4)", [co, it, wh2, op1.id]);
    const next = await create(tok(u1, 'u1'), { warehouseId: wh, actionType: 'RETURN', customerId: cu });
    assert.notEqual(next.json().data.id, op1.id);
    assert.equal((await q('SELECT count(*)::int AS n FROM intake_operations WHERE company_id=$1', [co]))[0].n, 3, 'ثلاث عمليات فقط');
    // الأرقام متتابعة بلا فجوات مستهلكة
    const nos = (await q('SELECT order_no FROM intake_operations WHERE company_id=$1 ORDER BY order_no', [co])).map((r) => r.order_no);
    assert.deepEqual(nos, ['IN0000001', 'IN0000002', 'IN0000003']);
    setPoolOverrideForTests(null);
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
