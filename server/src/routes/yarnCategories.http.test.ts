import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** شجرة تصنيفات الخيط: أربعة مستويات، منع التكرار، إنشاء/ربط صنف خيط ولون بلا تعديل القائم، وصلاحيات وعزل الفروع. */
test('yarn classification tree: levels, duplicates, resolve to kg item + colour, permissions, tenant isolation', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'yc_' + randomUUID().replaceAll('-', '');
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
    const coA = randomUUID(), coB = randomUUID(), adm = randomUUID(), keeper = randomUUID(), other = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','أ',true),($2,'B','ب',true)", [coA, coB]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$4,'adm','x','admin',true),($2,$4,'keeper','x','warehouse',true),($3,$5,'other','x','admin',true)", [adm, keeper, other, coA, coB]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    for (const c of [coA, coB]) await setCompanyActivationStatus(fakeClient as never, c, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = (id: string, co: string, role: string, perms: string[] = []) => signAuthToken({ sub: id, companyId: co, username: 'u', role, permissions: perms, isPlatformAdmin: false });
    const T = { adm: tok(adm, coA, 'admin'), keeperRO: tok(keeper, coA, 'warehouse'), keeperRW: tok(keeper, coA, 'warehouse', ['inventory.manage']), other: tok(other, coB, 'admin') };
    const call = (m: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: unknown, as = T.adm) => app.inject({ method: m, url: `/api/yarn/categories${path}`, headers: { authorization: `Bearer ${as}` }, payload: payload as never });
    const mk = async (b: Record<string, unknown>, as = T.adm) => { const r = await call('POST', '', b, as); assert.equal(r.statusCode, 201, r.body); return r.json().data.id as string; };

    // الصلاحيات: القراءة للجميع والكتابة بصلاحية إدارة المخزون
    assert.equal((await call('POST', '', { name: 'قطن' }, T.keeperRO)).statusCode, 403);
    assert.equal((await call('GET', '/tree', undefined, T.keeperRO)).statusCode, 200);
    assert.equal((await call('POST', '', {})).statusCode, 400, 'اسم أو كود مطلوب');

    // أربعة مستويات: اسم ← كود ← لون ← كود لون؛ والخامس مرفوض
    const l1 = await mk({ name: 'قطن مسرح' });
    const l2 = await mk({ code: 'NE30/1', parent_id: l1 }, T.keeperRW);
    const l3 = await mk({ name: 'أبيض', parent_id: l2 });
    const l4 = await mk({ code: 'W-01', parent_id: l3 });
    assert.equal((await call('POST', '', { name: 'x', parent_id: l4 })).statusCode, 400, 'لا مستوى خامس');
    assert.equal((await call('POST', '', { code: 'ne30/1', parent_id: l1 })).statusCode, 409, 'كود الخيط لا يتكرر ضمن الاسم نفسه');
    const l1b = await mk({ name: 'بوليستر' });
    await mk({ code: 'NE30/1', parent_id: l1b });   // نفس الكود تحت اسم آخر مسموح
    const tree = (await call('GET', '/tree')).json().data as Array<{ name: string; children: Array<{ code: string; children: Array<{ name: string; children: unknown[] }> }> }>;
    assert.equal(tree.length, 2);
    const cotton = tree.find((t) => t.name === 'قطن مسرح')!;
    assert.deepEqual([cotton.children[0].code, cotton.children[0].children[0].name, cotton.children[0].children[0].children.length], ['NE30/1', 'أبيض', 1]);

    // الإنشاء/الربط: صنف وزني (kg) ولون، idempotent، بلا تعديل القائم
    const rs = (b: Record<string, unknown>, as = T.adm) => call('POST', '/resolve', b, as);
    assert.equal((await rs({ level1CategoryId: l1, level2CategoryId: l2 }, T.keeperRO)).statusCode, 403);
    const r1 = await rs({ level1CategoryId: l1, level2CategoryId: l2, level3CategoryId: l3, level4CategoryId: l4 });
    assert.equal(r1.statusCode, 200, r1.body);
    const d1 = r1.json().data as { itemId: string; colorId: string; created: { item: boolean; color: boolean } };
    assert.deepEqual([d1.created.item, d1.created.color], [true, true]);
    const item = (await q('SELECT name, internal_code, unit, fabric_type, yarn_category_id FROM fabric_items WHERE id=$1', [d1.itemId]))[0];
    assert.deepEqual([item.name, item.internal_code, item.unit, item.fabric_type, item.yarn_category_id], ['قطن مسرح', 'NE30/1', 'kg', 'خيط', l2]);
    const d2 = (await rs({ level1CategoryId: l1, level2CategoryId: l2, level3CategoryId: l3, level4CategoryId: l4 })).json().data as { itemId: string; colorId: string; created: { item: boolean } };
    assert.deepEqual([d2.itemId, d2.colorId, d2.created.item], [d1.itemId, d1.colorId, false], 'يعيد الموجود ولا يكرر');
    assert.equal((await q("SELECT count(*)::int AS n FROM fabric_items WHERE company_id=$1 AND unit='kg'", [coA]))[0].n, 1);
    // ترابط خاطئ مرفوض (كود لا يتبع الاسم) وعقدة موقوفة لا تُستخدم
    const foreign = await mk({ code: 'X9', parent_id: l1b });
    assert.equal((await rs({ level1CategoryId: l1, level2CategoryId: foreign })).statusCode, 400);
    assert.equal((await call('PATCH', `/${l2}/toggle-status`, {})).statusCode, 200);
    assert.equal((await rs({ level1CategoryId: l1, level2CategoryId: l2 })).statusCode, 404, 'موقوف');
    assert.equal(((await call('GET', '/tree')).json().data as Array<{ name: string; children: unknown[] }>).find((t) => t.name === 'قطن مسرح')!.children.length, 0, 'الشجرة تخفي الموقوف');
    // تعديل الاسم لا يمسّ الصنف المنشأ سابقاً
    assert.equal((await call('PUT', `/${l1}`, { name: 'قطن مسرح جديد' })).statusCode, 200);
    assert.equal((await q('SELECT name FROM fabric_items WHERE id=$1', [d1.itemId]))[0].name, 'قطن مسرح');
    // عزل الفروع
    assert.equal(((await call('GET', '', undefined, T.other)).json().data as unknown[]).length, 0);
    assert.equal((await call('PUT', `/${l1}`, { name: 'اختراق' }, T.other)).statusCode, 404);
    assert.equal((await call('POST', '', { name: 'م', parent_id: l1 }, T.other)).statusCode, 404);
    setPoolOverrideForTests(null);
    await app.close();
  } finally {
    setPoolOverrideForTests(null);
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
