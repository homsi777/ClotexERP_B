import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('unified flows: price visibility for a limited warehouse account, raw خام entry without colour code on every path', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'rr_' + randomUUID().replaceAll('-', '');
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
    const co = randomUUID(), user = randomUUID(), box = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active,default_currency_code) VALUES ($1,'TR','تركيا تجريبي',true,'TRY')", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [user, co]);
    const wk = randomUUID(), ac = randomUUID(), nobody = randomUUID();
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active,full_name) VALUES ($1,$4,'wk','x','warehouse',true,'موظف مخزن'),($2,$4,'ac','x','accountant',true,'محاسب'),($3,$4,'nb','x','viewer',true,'بلا صلاحيات')", [wk, ac, nobody, co]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const token = signAuthToken({ sub: user, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = (id: string, role: string, permissions: string[]) => signAuthToken({ sub: id, companyId: co, username: role, role, permissions, isPlatformAdmin: false });
    const T = { admin: token, wk: tok(wk, 'warehouse', ['inventory.view', 'inventory.manage']), ac: tok(ac, 'accountant', ['sales.view']), nb: tok(nobody, 'viewer', []) };
    const as = (who: keyof typeof T) => (method: 'GET' | 'PUT' | 'POST' | 'PATCH', path: string, payload?: unknown) => app.inject({ method, url: path, headers: { authorization: `Bearer ${T[who]}` }, payload: payload as never });

    const adm = as('admin');
    const call = (tok: string, method: 'GET' | 'POST', url: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${tok}` }, payload: payload as never });
    const wh = randomUUID(), item = randomUUID(), supplier = randomUUID();
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W','مستودع الخام')", [wh, co]);
    await q("INSERT INTO suppliers(id,company_id,code,name) VALUES ($1,$2,'S1','مورد')", [supplier, co]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,supplier_code,name,fabric_stage) VALUES ($1,$2,'IMP-POPLIN-30-PLAIN','PLAIN','POPLIN 30','RAW')", [item, co]);
    const colorEmpty = randomUUID(), colorZero = randomUUID();
    await q("INSERT INTO fabric_colors(id,company_id,name_ar,color_code) VALUES ($1,$3,'خام',''),($2,$3,'خام','0')", [colorEmpty, colorZero, co]);

    // ───── 1) إدخال خام بلا كود لون ثم بالكود 0 على الخامة نفسها (مسار POST /api/inventory/rolls) ─────
    const r1 = await call(adm.length ? token : token, 'POST', '/api/inventory/rolls', { itemId: item, warehouseId: wh, colorId: colorEmpty, lengthM: 90, barcode: '0000101' });
    assert.equal(r1.statusCode, 201, r1.body);
    const r2 = await call(token, 'POST', '/api/inventory/rolls', { itemId: item, warehouseId: wh, colorId: colorZero, lengthM: 85, barcode: '0000102' });
    assert.equal(r2.statusCode, 201, 'خام/0 بعد خام/بلا كود لا يصطدمان: ' + r2.body);
    const r3 = await call(token, 'POST', '/api/inventory/rolls', { itemId: item, warehouseId: wh, lengthM: 80, barcode: '0000103' });
    assert.equal(r3.statusCode, 201, 'خام بلا لون أصلاً مسموح: ' + r3.body);

    // ───── 2) مسار تصنيف الشجرة (resolve) بلا مستوى كود اللون، ثم بالكود 0 ─────
    const cat = async (parent: string | null, name: string) => (await q("INSERT INTO fabric_categories(company_id,parent_id,code,name) VALUES ($1,$2,$3,$3) RETURNING id", [co, parent, name]))[0].id as string;
    const l1 = await cat(null, 'POPLIN 30'), l2 = await cat(l1, 'PLAIN'), l3 = await cat(l2, 'خام'), l4 = await cat(l3, '0');
    const rs1 = await call(token, 'POST', '/api/inventory/fabric-classification/resolve', { level1CategoryId: l1, level2CategoryId: l2, level3CategoryId: l3, warehouseId: wh });
    assert.equal(rs1.statusCode, 200, 'resolve بلا كود لون: ' + rs1.body);
    const rs2 = await call(token, 'POST', '/api/inventory/fabric-classification/resolve', { level1CategoryId: l1, level2CategoryId: l2, level3CategoryId: l3, level4CategoryId: l4, warehouseId: wh });
    assert.equal(rs2.statusCode, 200, 'resolve بالكود 0: ' + rs2.body);

    // ───── 3) مسار الاستلام/الشراء (receiveFabricRoll) بلا كود لون ثم بالكود 0 ─────
    const { receiveFabricRoll } = await import('../services/purchaseInvoiceService.js');
    const common = { materialName: 'POPLIN 30', designCode: 'PLAIN', supplierId: supplier, warehouseId: wh, invoiceNo: 'INV-1', lengthM: 70, fabricStage: 'RAW' as const };
    const rc1 = await receiveFabricRoll(fakeClient as never, co, user, { ...common, colorName: 'خام', colorCode: '', barcode: '0000201' } as never);
    const rc2 = await receiveFabricRoll(fakeClient as never, co, user, { ...common, colorName: 'خام', colorCode: '0', barcode: '0000202' } as never);
    assert.ok(rc1.rollId && rc2.rollId, 'استلام خام بلا كود ثم بكود 0');

    // ───── 4) صلاحيات الأسعار: إرسالية إدخال مسعّرة ─────
    const slipId = randomUUID();
    const opRes = await call(token, 'POST', '/api/intake-operations', { warehouseId: wh, actionType: 'PURCHASE', supplierId: supplier });
    assert.equal(opRes.statusCode, 201, opRes.body);
    const opId = opRes.json().data.id as string;
    await q("INSERT INTO intake_dispatch_slips(id,company_id,intake_operation_id,slip_no,slip_type,warehouse_id,supplier_id) VALUES ($1,$2,$3,'IS000001','PURCHASE',$4,$5)", [slipId, co, opId, wh, supplier]);
    const rollId = (await q("SELECT id FROM fabric_rolls WHERE company_id=$1 AND barcode='0000101'", [co]))[0].id;
    await q("INSERT INTO intake_dispatch_slip_lines(slip_id,fabric_roll_id,unit_price,line_total) VALUES ($1,$2,2.5,225)", [slipId, rollId]);
    const asAdmin = (await call(token, 'GET', `/api/intake-dispatch-slips/${slipId}`)).json().data;
    assert.equal(Number(asAdmin.lines[0].unit_price), 2.5, 'المدير يرى السعر');
    const asAcc = (await call(T.ac, 'GET', `/api/intake-dispatch-slips/${slipId}`)).json().data;
    assert.equal(Number(asAcc.lines[0].unit_price), 2.5, 'المحاسب يرى السعر');
    const wkRes = await call(T.wk, 'GET', `/api/intake-dispatch-slips/${slipId}`);
    assert.equal(wkRes.statusCode, 200, wkRes.body);
    const wkBody = JSON.stringify(wkRes.json());
    assert.equal(wkRes.json().data.lines[0].unit_price, null, 'موظف المخزن لا يرى سعر السطر');
    assert.equal(wkRes.json().data.lines[0].line_total, null);
    assert.ok(!/"suggestedPrices"/.test(wkBody), 'لا أسعار مقترحة لموظف المخزن');
    // الحجوزات: بلا مبالغ لموظف المخزن
    const resList = await call(T.wk, 'GET', '/api/stock-reservations');
    assert.ok(!/total|price|amount/i.test(resList.body.replace(/"totalAmount"/g, '')), 'لا أسعار بقائمة الحجوزات لموظف المخزن');
    // ───── 5) N-0201: نقل التوب بين مستودعين من نوعين مختلفين ─────
    const whFin = randomUUID();
    await q("INSERT INTO warehouses(id,company_id,code,name,fabric_stage) VALUES ($1,$2,'WF','مستودع الجاهز','FINISHED')", [whFin, co]);
    await q("UPDATE warehouses SET fabric_stage='RAW' WHERE id=$1", [wh]);
    const tRoll = (await q("SELECT id FROM fabric_rolls WHERE company_id=$1 AND barcode='0000101'", [co]))[0].id as string;
    const tBody = (extra: Record<string, unknown> = {}) => ({ fromWarehouseId: wh, toWarehouseId: whFin, clientRequestId: randomUUID(), lines: [{ fabricRollId: tRoll, quantity: 1 }], ...extra });
    const tNo = await call(token, 'POST', '/api/inventory/transfers', tBody());
    assert.equal(tNo.statusCode, 409, tNo.body); assert.match(tNo.body, /STAGE_MISMATCH|نوع القماش/);
    const tNoWk = await call(T.wk, 'POST', '/api/inventory/transfers', tBody({ confirmStageMismatch: true }));
    assert.notEqual(tNoWk.statusCode, 201, 'التأكيد لا يُحترم لمن لا يملك صلاحية التصنيف');
    const tOk = await call(token, 'POST', '/api/inventory/transfers', tBody({ confirmStageMismatch: true }));
    assert.equal(tOk.statusCode, 201, 'مع التأكيد بصلاحية: ' + tOk.body);
    await app.close(); setPoolOverrideForTests(null as never);
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
