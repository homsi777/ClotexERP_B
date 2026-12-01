import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** التصنيف الموسمي: فردي/جماعي، فلاتر، إجماليات، سرية القيمة، والاستيراد (جديدة/موجودة/تأكيد صريح). */
test('fabric season: set single/bulk, filters, summary (value gated), import rules, no leakage to roll DTO', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'fs_' + randomUUID().replaceAll('-', '');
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

    const co = randomUUID(), adm = randomUUID(), plain = randomUUID(), wh = randomUUID();
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [adm, co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active,perm_mode) VALUES ($1,$2,'plain','x','accountant',true,'CUSTOM')", [plain, co]);
    for (const code of ['p:inventory.items.view', 'p:inventory.items.edit', 'p:inventory.rolls.view']) {
      await q('INSERT INTO user_permission_grants(user_id, company_id, permission_code, granted_by) VALUES ($1,$2,$3,$4)', [plain, co, code, adm]);
    }
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W','م')", [wh, co]);
    for (const [id, code, name] of [[a, 'A1', 'خامة أ'], [b, 'B1', 'خامة ب'], [c, 'C1', 'خامة ج']]) {
      await q('INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,$3,$4)', [id, co, code, name]);
    }
    // المصنَّفة سابقاً افتراضياً: غير مصنف
    assert.equal((await q('SELECT season FROM fabric_items WHERE id=$1', [a]))[0].season, 'UNCLASSIFIED');
    await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,unit_cost,currency_code,status,actual_weight_kg) VALUES ($1,'R1',$2,$3,100,2,'USD','AVAILABLE',20)", [co, a, wh]);
    await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,unit_cost,currency_code,status,actual_weight_kg) VALUES ($1,'R2',$2,$3,50,4,'USD','AVAILABLE',10)", [co, b, wh]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = signAuthToken({ sub: adm, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const plainTok = signAuthToken({ sub: plain, companyId: co, username: 'plain', role: 'accountant', permissions: [], isPlatformAdmin: false });
    const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string, token: string, payload?: unknown) =>
      app.inject({ method, url: path, headers: { authorization: `Bearer ${token}` }, payload: payload as never });

    // تصنيف جماعي ثم فردي
    const bulk = await call('PATCH', '/api/fabric/items/season', tok, { ids: [a, b], season: 'SUMMER' });
    assert.equal(bulk.statusCode, 200, bulk.body);
    assert.equal(bulk.json().data.changed, 2);
    assert.equal((await call('PATCH', '/api/fabric/items/season', tok, { ids: [b], season: 'WINTER' })).statusCode, 200);
    const list = async (qs: string) => (await call('GET', `/api/fabric/items${qs}`, tok)).json().data as Array<{ id: string; season: string }>;
    assert.deepEqual((await list('?season=SUMMER')).map((x) => x.id), [a]);
    assert.deepEqual((await list('?season=WINTER')).map((x) => x.id), [b]);
    assert.deepEqual((await list('?season=UNCLASSIFIED')).map((x) => x.id), [c]);
    assert.equal((await list('')).length, 3, 'بلا فلتر تظهر كل الخامات (بلا تكرار تعريفات)');

    // الأتواب تعيد الموسم من الخامة وتُفلتر به، وبلا تسريب للموسم بحقول التوب
    const rolls = (await call('GET', '/api/inventory/rolls?season=SUMMER', tok)).json();
    assert.equal(rolls.total, 1);
    assert.ok(!('season' in rolls.data[0]), 'الموسم لا يظهر ضمن بيانات التوب');

    // الإجماليات لكل موسم، والقيمة فقط لمن يملك عرض المالية
    const sum = (await call('GET', '/api/fabric/items/season-summary', tok)).json().data as Array<{ season: string; rolls: number; meters: number; kg: number; value?: Array<{ amount: number }> }>;
    const by = (s: string) => sum.find((x) => x.season === s)!;
    assert.equal(by('SUMMER').rolls, 1); assert.equal(by('SUMMER').meters, 100); assert.equal(by('SUMMER').kg, 20); assert.equal(by('SUMMER').value?.[0].amount, 200);
    assert.equal(by('WINTER').meters, 50); assert.equal(by('WINTER').value?.[0].amount, 200);
    const sumPlain = (await call('GET', '/api/fabric/items/season-summary', plainTok)).json().data as Array<{ value?: unknown }>;
    assert.ok(sumPlain.every((x) => x.value === undefined), 'القيمة مخفية عمّن بلا صلاحية عرض المالية');

    // لا حركات مخزنية ولا قيود محاسبية بتغيير الموسم
    assert.equal(Number((await q('SELECT count(*)::int AS n FROM journal_entries WHERE company_id=$1', [co]))[0].n), 0);
    assert.ok(Number((await q("SELECT count(*)::int AS n FROM audit_logs WHERE company_id=$1 AND action='FABRIC_SEASON_SET'", [co]))[0].n) >= 2);

    // إنشاء يدوي بموسم، واستعلام الموسم الحالي لملف الاستيراد
    const created = await call('POST', '/api/fabric/items', tok, { name: 'جديدة', internal_code: 'N1', season: 'WINTER' });
    assert.equal(created.statusCode, 201, created.body);
    assert.equal(created.json().data.season, 'WINTER');
    const lk = (await call('POST', '/api/fabric/items/season-lookup', tok, { items: [{ name: 'خامة أ', code: 'A1' }, { name: 'غير موجودة', code: 'ZZ' }] })).json().data;
    assert.equal(lk[0].season, 'SUMMER'); assert.equal(lk[1].season, null);

    // قواعد الاستيراد: غير المصنفة تُحدَّد، والمصنفة لا تتغير إلا بتأكيد صريح
    const { applyImportSeason } = await import('../services/stockImportJobService.js');
    const cl = fakeClient as never;
    await applyImportSeason(cl, co, c, { itemName: 'x', quantity: 1, season: 'SUMMER' });
    assert.equal((await q('SELECT season FROM fabric_items WHERE id=$1', [c]))[0].season, 'SUMMER');
    await applyImportSeason(cl, co, c, { itemName: 'x', quantity: 1, season: 'WINTER' });
    assert.equal((await q('SELECT season FROM fabric_items WHERE id=$1', [c]))[0].season, 'SUMMER', 'مصنفة: لا تغيير بلا تأكيد');
    await applyImportSeason(cl, co, c, { itemName: 'x', quantity: 1, season: 'WINTER', seasonOverwrite: true });
    assert.equal((await q('SELECT season FROM fabric_items WHERE id=$1', [c]))[0].season, 'WINTER');
    await applyImportSeason(cl, co, a, { itemName: 'x', quantity: 1, season: 'UNCLASSIFIED', seasonOverwrite: true });
    assert.equal((await q('SELECT season FROM fabric_items WHERE id=$1', [a]))[0].season, 'SUMMER', 'غير مصنف لا يمحو تصنيفاً');

    await app.close();
  } finally {
    setPoolOverrideForTests(null as never);
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
