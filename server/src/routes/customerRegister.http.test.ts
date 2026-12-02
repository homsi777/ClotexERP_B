import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('customers register: categories (no duplicates, audit), finance gated on the server, print/export scopes', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'cr_' + randomUUID().replaceAll('-', '');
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
    const a = randomUUID(), b = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع أ',true),($2,'B','فرع ب',true)", [a, b]);
    const mk = async (company: string, name: string, role: string) => {
      const id = randomUUID();
      await q('INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,$3,$4,$5,true)', [id, company, name, 'x', role]);
      return id;
    };
    const acc = await mk(a, 'acc', 'accountant');
    const keeper = await mk(a, 'keeper', 'viewer'); // مستخدم بوضع الدور بلا صفة مالية (أمين مستودع/مشاهد)
    const custPrint = await mk(a, 'cprint', 'accountant');
    const custFin = await mk(a, 'cfin', 'accountant');
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    for (const c of [a, b]) await setCompanyActivationStatus(fakeClient as never, c, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { saveUserPermissions } = await import('../services/userPermissionService.js');
    // مخصّص: عرض + طباعة + تصدير للعملاء، بلا «المعلومات المالية»
    await saveUserPermissions(fakeClient as never, { companyId: a, targetUserId: custPrint, changedBy: acc, mode: 'CUSTOM', codes: ['p:customers.view', 'p:customers.print', 'p:customers.export', 'p:customers.edit'] });
    // مخصّص: نفس الصلاحيات + «عرض المعلومات المالية للعملاء»
    await saveUserPermissions(fakeClient as never, { companyId: a, targetUserId: custFin, changedBy: acc, mode: 'CUSTOM', codes: ['p:customers.view', 'p:customers.print', 'p:customers.export', 'p:customers.finance.view'] });

    const { signAuthToken } = await import('../middleware/auth.js');
    const tok = (id: string, name: string, role: string, company = a) => signAuthToken({ sub: id, companyId: company, username: name, role, permissions: [], isPlatformAdmin: false });
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const call = (method: 'GET' | 'PUT' | 'POST', path: string, token: string, payload?: unknown) =>
      app.inject({ method, url: path, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
    const T = tok(acc, 'acc', 'accountant');

    // ── التصنيفات الافتراضية والأعداد ──
    const cats0 = (await call('GET', '/api/customers/categories', T)).json().data;
    assert.deepEqual(cats0.categories.map((c: { name: string }) => c.name), ['حريمي', 'رجالي', 'أطفال']);
    const women = cats0.categories[0].id, men = cats0.categories[1].id, kids = cats0.categories[2].id;

    // إنشاء عملاء: واحد بتصنيفين، واحد بتصنيف، واحد بلا تصنيف
    const create = async (name: string, categoryIds?: string[]) => {
      const r = await call('POST', '/api/customers', T, { name, phone: '0100', email: '', address: 'ش1', notes: '', telegramChatId: '', telegramEnabled: false, telegramLabel: '', ...(categoryIds ? { categoryIds } : {}) });
      assert.equal(r.statusCode, 201, r.body);
      return r.json().data.id as string;
    };
    const both = await create('مريم والأولاد', [women, kids]);
    const man = await create('محمد رجالي', [men]);
    const none = await create('بلا تصنيف');
    const otherCo = randomUUID();
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'X','عميل فرع آخر')", [otherCo, b]);

    const counts = (await call('GET', '/api/customers/categories', T)).json().data;
    const n = (id: string) => counts.categories.find((c: { id: string }) => c.id === id).count;
    assert.equal(n(women), 1); assert.equal(n(men), 1); assert.equal(n(kids), 1);
    assert.equal(counts.unclassified, 1); assert.equal(counts.total, 3, 'عدّاد فرعه فقط');

    // ── التصفية: بلا تكرار + مع البحث + غير مصنف ──
    const list = async (qs: string, token = T) => (await call('GET', `/api/customers?${qs}`, token)).json();
    let r = await list(`categoryIds=${women},${kids}`);
    assert.equal(r.total, 1, 'عميل بتصنيفين لا يتكرر');
    assert.equal(r.data.length, 1);
    assert.deepEqual(r.data[0].categories.map((c: { name: string }) => c.name).sort(), ['أطفال', 'حريمي']);
    r = await list('categoryIds=none'); assert.deepEqual(r.data.map((x: { id: string }) => x.id), [none]);
    r = await list(`categoryIds=${women},none`); assert.equal(r.total, 2);
    r = await list(`categoryIds=${women}&search=${encodeURIComponent('محمد')}`); assert.equal(r.total, 0, 'التصنيف + البحث معاً');
    r = await list(`search=${encodeURIComponent('محمد')}`); assert.equal(r.total, 1);

    // ── تعديل التصنيف + سجل التدقيق ──
    const put = await call('PUT', `/api/customers/${none}/categories`, T, { categoryIds: [men, kids] });
    assert.equal(put.statusCode, 200); assert.equal(put.json().data.changed, true);
    const noop = await call('PUT', `/api/customers/${none}/categories`, T, { categoryIds: [kids, men] });
    assert.equal(noop.json().data.changed, false, 'نفس المجموعة لا تُسجَّل');
    let logs = await q("SELECT description FROM party_activity_logs WHERE party_id=$1 AND activity_type='CATEGORY_CHANGED'", [none]);
    assert.equal(logs.length, 1); assert.match(logs[0].description, /غير مصنف/);
    // تصنيف جماعي (إضافة) + سجل
    const bulk = await call('POST', '/api/customers/categories/bulk-assign', T, { customerIds: [man, none], categoryIds: [women], mode: 'add' });
    assert.equal(bulk.statusCode, 200, bulk.body); assert.deepEqual(bulk.json().data, { matched: 2, changed: 2 });
    assert.equal((await q("SELECT 1 FROM customer_category_links WHERE customer_id=$1", [man])).length, 2);
    logs = await q("SELECT 1 FROM party_activity_logs WHERE activity_type='CATEGORY_CHANGED' AND description LIKE 'تصنيف جماعي%'");
    assert.equal(logs.length, 2);
    // بلا صلاحية تعديل لا تصنيف جماعي
    assert.equal((await call('POST', '/api/customers/categories/bulk-assign', tok(custFin, 'cfin', 'accountant'), { customerIds: [man], categoryIds: [kids] })).statusCode, 403);
    // إضافة تصنيف جديد + منع التكرار و«غير مصنف»
    assert.equal((await call('POST', '/api/customers/categories', T, { name: 'عروس' })).statusCode, 201);
    assert.equal((await call('POST', '/api/customers/categories', T, { name: 'رجالي' })).statusCode, 409);
    assert.equal((await call('POST', '/api/customers/categories', T, { name: 'غير مصنف' })).statusCode, 400);
    // تصنيف عميل من فرع آخر مرفوض
    assert.equal((await call('PUT', `/api/customers/${otherCo}/categories`, T, { categoryIds: [men] })).statusCode, 404);

    // ── المالية: رصيد افتتاحي + قيود يدوية بعملتين (لا تغيير بآلية الحساب) ──
    const { ensureCompanyInvoiceGlAccounts, getGlAccountIdByKey, GL_KEYS } = await import('../services/glCoaService.js');
    await ensureCompanyInvoiceGlAccounts(fakeClient as never, a);
    const ar = await getGlAccountIdByKey(fakeClient as never, a, GL_KEYS.AR);
    const post = async (src: 'OPENING' | 'MANUAL', cur: string, debit: number, credit: number, key: string) => {
      const je = (await q("INSERT INTO journal_entries(company_id,entry_no,entry_date,description,source_type,source_id,status) VALUES ($1,$2,current_date,'t',$3,gen_random_uuid(),'POSTED') RETURNING id", [a, key, src]))[0].id;
      await q("INSERT INTO journal_lines(company_id,entry_id,line_no,gl_account_id,party_type,party_id,description,debit,credit,currency_code) VALUES ($1,$2,1,$3,'CUSTOMER',$4,'t',$5,$6,$7)", [a, je, ar, man, debit, credit, cur]);
    };
    await post('OPENING', 'EGP', 500, 0, 'J1');
    await post('MANUAL', 'USD', 300, 0, 'J2');
    await post('MANUAL', 'USD', 0, 100, 'J3');
    const fin = await list(`finance=1&search=${encodeURIComponent('محمد')}`);
    const mf = fin.data[0].finance as Array<Record<string, unknown>>;
    assert.deepEqual(mf.find((x) => x.currency === 'EGP'), { currency: 'EGP', previousBalance: 500, ordersValue: 0, payments: 0, remaining: 500 });
    assert.deepEqual(mf.find((x) => x.currency === 'USD'), { currency: 'USD', previousBalance: 0, ordersValue: 300, payments: 100, remaining: 200 });
    // مطابقة مع محرك الأرصدة القائم
    const bal = await call('GET', '/api/party-balances/customers', T);
    const rowB = (bal.json().data.rows as Array<{ id: string; currencies: Array<{ currency: string; balance: number }> }>).find((x) => x.id === man)!;
    assert.equal(rowB.currencies.find((c) => c.currency === 'USD')!.balance, 200);
    assert.equal(rowB.currencies.find((c) => c.currency === 'EGP')!.balance, 500);
    assert.deepEqual(fin.financeTotals.find((x: { currency: string }) => x.currency === 'USD').remaining, 200);
    // فلتر «عليهم رصيد»
    r = await list('debtor=1'); assert.deepEqual(r.data.map((x: { id: string }) => x.id), [man]);

    // ── صلاحية المعلومات المالية على الخادم ──
    const K = tok(keeper, 'keeper', 'viewer'), P = tok(custPrint, 'cprint', 'accountant'), F = tok(custFin, 'cfin', 'accountant');
    for (const [label, token] of [['مشاهد بلا صلاحية', K], ['مخصّص بلا صلاحية', P]] as const) {
      const noFin = await list('finance=1', token);
      assert.equal(noFin.canSeeFinance, false, label);
      assert.ok(noFin.data.every((x: Record<string, unknown>) => !('finance' in x)), label + ': لا بيانات مالية بالاستجابة');
      assert.equal(noFin.financeTotals, undefined, label);
      assert.equal((await call('GET', '/api/customers?debtor=1', token)).statusCode, 403, label + ': فلتر المدينين');
      assert.equal((await call('POST', '/api/customers/register/print', token, { scope: 'all', includeFinance: true })).statusCode, 403, label + ': طباعة بالأرصدة');
      assert.equal((await call('POST', '/api/customers/register/export', token, { scope: 'filtered', filters: { debtor: true } })).statusCode, 403, label + ': تصدير بفلتر المدينين');
    }
    assert.equal((await call('POST', '/api/customers/register/print', P, { scope: 'all' })).statusCode, 200, 'الطباعة بلا مالية مسموحة لمن يملك الطباعة');
    const okFin = await list('finance=1', F); assert.equal(okFin.canSeeFinance, true);
    assert.ok(okFin.data.find((x: { id: string }) => x.id === man).finance.length === 2);
    assert.equal((await call('POST', '/api/customers/register/print', F, { scope: 'all', includeFinance: true })).statusCode, 200);
    // ROLE: المحاسب يرى افتراضياً
    assert.equal((await list('finance=1')).canSeeFinance, true);

    // ── نطاقات الطباعة/التصدير ──
    const pd = async (body: unknown, token = T) => (await call('POST', '/api/customers/register/print', token, body)).json().data;
    let d = await pd({ scope: 'all' });
    assert.equal(d.total, 3); assert.equal(d.branchName, 'فرع أ'); assert.ok(d.rows.every((x: Record<string, unknown>) => !('finance' in x)), 'بلا includeFinance لا أرصدة');
    d = await pd({ scope: 'filtered', filters: { categoryIds: [women] } }); assert.equal(d.total, 3);
    d = await pd({ scope: 'selected', ids: [man] }); assert.deepEqual(d.rows.map((x: { id: string }) => x.id), [man]);
    d = await pd({ scope: 'selected', ids: [otherCo] }); assert.equal(d.total, 0, 'تحديد عميل فرع آخر لا يعيد شيئاً');
    d = await pd({ scope: 'all', includeFinance: true }); assert.ok(d.financeTotals.length === 2);
    assert.equal((await call('POST', '/api/customers/register/print', T, { scope: 'selected' })).statusCode, 400);
    await app.close();
  } finally {
    setPoolOverrideForTests(null);
    await db.query('ROLLBACK');
    await db.end();
  }
});
