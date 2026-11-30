import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** السلف: طلب ← مراجعة ← اعتماد ← صرف، بصلاحيات مفصولة عن الرواتب، ومفروضة من الخادم. */
test('advances: HR requests only, reviewer reviews, owner approves and disburses; no cash movement without the disburse permission', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'ap_' + randomUUID().replaceAll('-', '');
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

    const co = randomUUID(), adm = randomUUID(), cashbox = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [adm, co]);
    await q("INSERT INTO cashboxes(id,company_id,code,name,currency_code,current_balance,account_kind) VALUES ($1,$2,'C1','الصندوق','USD',50000,'CASH')", [cashbox, co]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();

    // مستخدمون بوضع «مخصّص» بنفس أكواد القوالب الثلاثة التي يزرعها الترحيل
    const codes = {
      hr: ['p:hr.attendance.view', 'p:hr.attendance.create', 'p:hr.attendance.edit', 'p:hr.payroll.view', 'p:hr.payroll.create', 'p:hr.payroll.edit', 'p:hr.advances.view', 'p:hr.advances.create', 'p:hr.advances.edit'],
      reviewer: ['p:hr.payroll.view', 'p:hr.payroll.review', 'p:hr.advances.view', 'p:hr.advances.review'],
      owner: ['p:hr.payroll.view', 'p:hr.payroll.approve', 'p:hr.payroll.disburse', 'p:hr.advances.view', 'p:hr.advances.review', 'p:hr.advances.approve', 'p:hr.advances.disburse'],
    } as const;
    const users: Record<string, { id: string; token: string }> = {};
    for (const [key, perm] of Object.entries(codes)) {
      const id = randomUUID();
      await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active,perm_mode) VALUES ($1,$2,$3,'x','accountant',true,'CUSTOM')", [id, co, key]);
      for (const c of perm) await q('INSERT INTO user_permission_grants(user_id, company_id, permission_code, granted_by) VALUES ($1,$2,$3,$4)', [id, co, c, adm]);
      users[key] = { id, token: signAuthToken({ sub: id, companyId: co, username: key, role: 'accountant', permissions: [], isPlatformAdmin: false }) };
    }
    const adminToken = signAuthToken({ sub: adm, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, token: string, payload?: unknown) =>
      app.inject({ method, url: path, headers: { authorization: `Bearer ${token}` }, payload: payload as never });
    const balance = async () => Number((await q('SELECT current_balance FROM cashboxes WHERE id=$1', [cashbox]))[0].current_balance);
    const advCount = async () => Number((await q('SELECT count(*)::int AS n FROM payroll_employee_advances WHERE company_id=$1', [co]))[0].n);

    const emp = (await call('POST', '/api/payroll/employees', adminToken, { employeeCode: 'E1', fullName: 'موظف', baseSalary: 9000, currencyCode: 'USD', salaryPeriod: 'monthly', hireDate: '2020-01-01' })).json().data;

    // ───── الموارد البشرية: طلب وتعديل فقط ─────
    const req1 = await call('POST', '/api/payroll/advances', users.hr.token, { employeeId: emp.id, amount: 1200, installmentCount: 3, advanceDate: '2026-11-01', installmentStartMonth: 11, installmentStartYear: 2026 });
    assert.equal(req1.statusCode, 201, req1.body);
    const advId = req1.json().data.id as string;
    assert.equal(req1.json().data.status, 'REQUESTED');
    assert.equal(await balance(), 50000, 'الطلب لا يحرّك الصندوق');
    assert.equal((await q('SELECT count(*)::int AS n FROM advance_installments WHERE advance_id=$1', [advId]))[0].n, 3);
    // صرف فوري بصندوق ممنوع على الموارد البشرية (المسار الجديد والقديم)
    const before = await advCount();
    assert.equal((await call('POST', '/api/payroll/advances', users.hr.token, { employeeId: emp.id, amount: 500, cashboxId: cashbox })).statusCode, 403);
    assert.equal((await call('POST', `/api/payroll/employees/${emp.id}/advance`, users.hr.token, { amount: 500, cashboxId: cashbox })).statusCode, 403);
    assert.equal(await advCount(), before, 'لم تُنشأ سلفة');
    assert.equal(await balance(), 50000, 'لا حركة صندوق من الموارد البشرية');
    assert.equal((await q("SELECT count(*)::int AS n FROM vouchers WHERE company_id=$1", [co]))[0].n, 0);
    // لا يصرف راتباً ولا يدخل مسير الصرف
    assert.equal((await call('POST', `/api/payroll/employees/${emp.id}/pay-salary`, users.hr.token, { cashboxId: cashbox })).statusCode, 403);
    // تعديل الطلب وجدول الأقساط
    assert.equal((await call('PUT', `/api/payroll/advances/${advId}`, users.hr.token, { amount: 1500, installmentCount: 3, installmentStartMonth: 11, installmentStartYear: 2026 })).statusCode, 200);
    const insts = await q('SELECT due_month, amount::text AS amount FROM advance_installments WHERE advance_id=$1 ORDER BY installment_no', [advId]);
    assert.equal(insts.reduce((n, r) => n + Number(r.amount), 0), 1500);
    assert.equal((await call('PUT', `/api/payroll/advances/${advId}/installments`, users.hr.token, { installments: [{ month: 12, year: 2026, amount: 1000 }, { month: 1, year: 2027, amount: 500 }] })).statusCode, 200);
    // لا مراجعة ولا اعتماد ولا صرف ولا تعليم قسط مدفوعاً
    for (const step of ['review', 'approve', 'disburse']) {
      assert.equal((await call('POST', `/api/payroll/advances/${advId}/${step}`, users.hr.token, { cashboxId: cashbox })).statusCode, 403, `HR لا ينفّذ ${step}`);
    }
    const instId = (await q('SELECT id FROM advance_installments WHERE advance_id=$1 ORDER BY installment_no LIMIT 1', [advId]))[0].id;
    assert.equal((await call('PATCH', `/api/payroll/advance-installments/${instId}/mark-paid`, users.hr.token, {})).statusCode, 403);
    assert.equal((await call('GET', '/api/payroll/advances', users.hr.token)).statusCode, 200);
    assert.equal((await call('GET', '/api/payroll/advance-installments', users.hr.token)).statusCode, 200);

    // ───── المراجعة والمراقبة: اطلاع ومراجعة فقط ─────
    assert.equal((await call('GET', '/api/payroll/advances', users.reviewer.token)).json().data.length, 1);
    assert.equal((await call('POST', '/api/payroll/advances', users.reviewer.token, { employeeId: emp.id, amount: 100 })).statusCode, 403, 'لا ينشئ');
    assert.equal((await call('PUT', `/api/payroll/advances/${advId}`, users.reviewer.token, { amount: 99 })).statusCode, 403, 'لا يعدّل');
    assert.equal((await call('POST', `/api/payroll/advances/${advId}/approve`, users.reviewer.token, {})).statusCode, 403, 'لا يعتمد');
    assert.equal((await call('POST', `/api/payroll/advances/${advId}/disburse`, users.reviewer.token, { cashboxId: cashbox })).statusCode, 403, 'لا يصرف');
    assert.equal((await call('POST', `/api/payroll/advances/${advId}/review`, users.reviewer.token, {})).statusCode, 200);
    assert.equal((await q('SELECT status FROM payroll_employee_advances WHERE id=$1', [advId]))[0].status, 'REVIEWED');
    // أي تعديل بعد المراجعة يُلغيها
    assert.equal((await call('PUT', `/api/payroll/advances/${advId}`, users.hr.token, { notes: 'تعديل' })).statusCode, 200);
    assert.equal((await q('SELECT status FROM payroll_employee_advances WHERE id=$1', [advId]))[0].status, 'REQUESTED');
    assert.equal((await call('POST', `/api/payroll/advances/${advId}/review`, users.reviewer.token, {})).statusCode, 200);

    // ───── المالك: اعتماد ثم صرف، واعتماد تسجيل القسط ─────
    assert.equal((await call('POST', `/api/payroll/advances/${advId}/disburse`, users.owner.token, { cashboxId: cashbox })).statusCode, 400, 'لا صرف قبل الاعتماد');
    assert.equal((await call('POST', `/api/payroll/advances/${advId}/approve`, users.owner.token, {})).statusCode, 200);
    assert.equal(await balance(), 50000, 'الاعتماد وحده لا يحرّك الصندوق');
    const paid = await call('POST', `/api/payroll/advances/${advId}/disburse`, users.owner.token, { cashboxId: cashbox });
    assert.equal(paid.statusCode, 200, paid.body);
    assert.equal(await balance(), 50000 - 1500, 'الصرف يخصم الصندوق');
    assert.equal((await q('SELECT status FROM payroll_employee_advances WHERE id=$1', [advId]))[0].status, 'DISBURSED');
    assert.equal((await q("SELECT count(*)::int AS n FROM vouchers WHERE company_id=$1 AND status='CONFIRMED'", [co]))[0].n, 1);
    assert.equal((await call('POST', `/api/payroll/advances/${advId}/disburse`, users.owner.token, { cashboxId: cashbox })).statusCode, 400, 'لا صرف مرتين');
    const liveInst = (await q('SELECT id FROM advance_installments WHERE advance_id=$1 ORDER BY installment_no LIMIT 1', [advId]))[0].id;
    assert.equal((await call('PATCH', `/api/payroll/advance-installments/${liveInst}/mark-paid`, users.owner.token, {})).statusCode, 200);

    // ───── مسار قديم: دور افتراضي بصلاحية «إدارة السلف» يحتفظ بسلوكه، والمدير ينفّذ الصرف الفوري ─────
    const legacyId = randomUUID();
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active,perm_mode) VALUES ($1,$2,'leg','x','accountant',true,'ROLE')", [legacyId, co]);
    const legacy = signAuthToken({ sub: legacyId, companyId: co, username: 'leg', role: 'accountant', permissions: ['advances.manage'], isPlatformAdmin: false });
    assert.equal((await call('POST', '/api/payroll/advances', legacy, { employeeId: emp.id, amount: 100 })).statusCode, 201, 'دور قديم بإدارة السلف يحتفظ بسلوكه');
    assert.equal((await call('POST', `/api/payroll/advances/${advId}/approve`, legacy, {})).statusCode, 403, 'الاعتماد برمزه الخاص فقط');
    const immediate = await call('POST', '/api/payroll/advances', adminToken, { employeeId: emp.id, amount: 300, cashboxId: cashbox });
    assert.equal(immediate.statusCode, 201, immediate.body);
    assert.equal(immediate.json().data.status, 'DISBURSED');
    assert.equal(await balance(), 50000 - 1500 - 300);

    // ───── سجل التدقيق ─────
    const actions = (await q('SELECT DISTINCT action FROM audit_logs WHERE company_id=$1', [co])).map((r) => r.action);
    for (const a of ['ADVANCE_REQUESTED', 'ADVANCE_REQUEST_EDITED', 'ADVANCE_SCHEDULE_CHANGED', 'ADVANCE_REVIEWED', 'ADVANCE_APPROVED', 'PAYROLL_ADVANCE_CREATED', 'PAYROLL_INSTALLMENT_MARKED_PAID']) {
      assert.ok(actions.includes(a), `سجل التدقيق يحوي ${a}`);
    }
    setPoolOverrideForTests(null);
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
