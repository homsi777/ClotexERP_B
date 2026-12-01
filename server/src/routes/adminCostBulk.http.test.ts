import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** التسعير الإداري الجماعي وقيمة المخزون: للمالك فقط، التكلفة مستقلة عن سعر البيع، ولا مساس بالمحاسبة أو الكميات. */
test('admin cost bulk pricing + stock valuation (owner only, independent from selling price, accounting untouched)', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'ac_' + randomUUID().replaceAll('-', '');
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

    const co = randomUUID(), owner = randomUUID(), plain = randomUUID(), wh = randomUUID(), wh2 = randomUUID();
    const itA = randomUUID(), itB = randomUUID(), c1 = randomUUID(), c2 = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$3,'owner','x','admin',true),($2,$3,'plain','x','admin',true)", [owner, plain, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$3,'W1','الرئيسي'),($2,$3,'W2','الثاني')", [wh, wh2, co]);
    await q("INSERT INTO fabric_items(id,company_id,name,internal_code,is_active,default_selling_price) VALUES ($1,$3,'خامة أ','A1',true,10),($2,$3,'خامة ب','B2',true,NULL)", [itA, itB, co]);
    await q("INSERT INTO fabric_colors(id,company_id,name_ar,color_code) VALUES ($1,$3,'أحمر','R1'),($2,$3,'أزرق','B1')", [c1, c2, co]);
    let n = 0;
    const roll = (item: string, color: string, w: string, m: number, kg: number | null, basis: 'LENGTH' | 'WEIGHT') =>
      q("INSERT INTO fabric_rolls(id,company_id,barcode,item_id,color_id,warehouse_id,length_m,actual_weight_kg,width_cm,gsm,status,entry_basis,unit_cost) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,150,150,'AVAILABLE',$9,3)", [randomUUID(), co, `B${++n}`, item, color, w, m, kg, basis]);
    for (let i = 0; i < 3; i++) await roll(itA, c1, wh, 100, 20, 'LENGTH');
    for (let i = 0; i < 2; i++) await roll(itA, c2, wh, 50, 10, 'LENGTH');
    for (let i = 0; i < 2; i++) await roll(itB, c1, wh, 0, 40, 'WEIGHT');
    await roll(itB, c1, wh2, 0, 25, 'WEIGHT');
    const snap = async () => JSON.stringify(await q('SELECT id, length_m::text, actual_weight_kg::text, status, unit_cost::text FROM fabric_rolls WHERE company_id=$1 ORDER BY id', [co]));
    const before = await snap();

    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = (id: string, plat: boolean) => signAuthToken({ sub: id, companyId: co, username: 'u', role: 'admin', permissions: [], isPlatformAdmin: plat });
    const call = (method: 'GET' | 'POST' | 'PUT', path: string, payload?: unknown, as = tok(owner, true)) =>
      app.inject({ method, url: `/api/platform/admin-cost${path}${path.includes('?') ? '&' : '?'}branchId=${co}`, headers: { authorization: `Bearer ${as}` }, payload: payload as never });
    const data = <T,>(r: { json: () => { data: T } }) => r.json().data;
    type Val = { totalRolls: number; pricedRolls: number; unpricedRolls: number; costCoveragePct: number; costByCurrency: Array<{ currency: string; value: number; rolls: number }>; noSellPriceRolls: number; sellRolls: number; sellValueUsd: number; notConvertibleRolls: number; comparable: { rolls: number; costUsd: number; sellUsd: number; profit: number; marginPct: number; sharePct: number } };
    type Tbl = { rows: Array<{ costValue: Array<{ currency: string; value: number }> }>; warehouses: unknown[] };
    const sel = (...g: Array<[string, string | null]>) => ({ groups: g.map(([itemId, colorId]) => ({ itemId, colorId })) });

    // 0) السرية: غير المالك (ولو مدير) مرفوض من كل المسارات
    for (const p of ['/stock', '/valuation', '/batches']) assert.equal((await call('GET', p, undefined, tok(plain, false))).statusCode, 403, p);
    assert.equal((await call('POST', '/bulk-apply', { selection: sel([itA, c1]), cost: 1, basis: 'METER', currency: 'USD' }, tok(plain, false))).statusCode, 403);
    assert.equal((await call('PUT', '/selling-prices', { items: [{ itemId: itA, price: 1 }] }, tok(plain, false))).statusCode, 403);

    // 1) البداية: لا تكلفة → لا تقييم (لا صفر مختلَق)
    let v = data<Val>(await call('GET', '/valuation'));
    assert.deepEqual([v.totalRolls, v.pricedRolls, v.unpricedRolls, v.costByCurrency.length], [8, 0, 8, 0]);
    assert.deepEqual([v.sellRolls, v.noSellPriceRolls], [5, 3]);
    assert.equal(v.sellValueUsd, 3 * 100 * 10 + 2 * 50 * 10);

    // 2) رفض تكلفة صفرية
    assert.equal((await call('POST', '/bulk-preview', { selection: sel([itA, c1]), cost: 0, basis: 'METER', currency: 'USD' })).statusCode, 400);

    // 3) معاينة ثم تطبيق على لون محدد بالمتر (غير المسعّرة فقط) — المعاينة لا تحفظ
    const body1 = { selection: sel([itA, c1]), cost: 2, basis: 'METER', currency: 'USD', mode: 'MISSING_ONLY' };
    const pv = data<{ affectedRolls: number; meters: number; newValue: number }>(await call('POST', '/bulk-preview', body1));
    assert.deepEqual([pv.affectedRolls, pv.meters, pv.newValue], [3, 300, 600]);
    assert.equal(data<Val>(await call('GET', '/valuation')).pricedRolls, 0, 'المعاينة لا تحفظ');
    const ap = await call('POST', '/bulk-apply', body1);
    assert.equal(ap.statusCode, 200, ap.body);
    v = data<Val>(await call('GET', '/valuation'));
    assert.deepEqual(v.costByCurrency, [{ currency: 'USD', value: 600, rolls: 3 }]);
    assert.equal(v.comparable.rolls, 3);
    assert.equal(v.comparable.sellUsd, 3000);
    assert.equal(v.comparable.profit, 2400);
    assert.equal(v.comparable.marginPct, 80);
    assert.equal(v.comparable.sharePct, 37.5);

    // 4) خامة كاملة بألوانها: «غير المسعّرة فقط» لا يمسّ المسعّرة سابقاً
    const b2 = { selection: sel([itA, c1], [itA, c2]), cost: 3, basis: 'METER', currency: 'USD', mode: 'MISSING_ONLY' };
    const pv2 = data<{ affectedRolls: number; leftUntouched: number; newValue: number }>(await call('POST', '/bulk-preview', b2));
    assert.deepEqual([pv2.affectedRolls, pv2.leftUntouched, pv2.newValue], [2, 3, 300]);
    assert.equal((await call('POST', '/bulk-apply', b2)).statusCode, 200);

    // 5) «جميع المحددة» يستبدل المسعّرة ويحفظ التكلفة السابقة
    const b3 = { selection: sel([itA, c1]), cost: 2.5, basis: 'METER', currency: 'USD', mode: 'ALL' };
    assert.equal(data<{ alreadyPricedAffected: number }>(await call('POST', '/bulk-preview', b3)).alreadyPricedAffected, 3);
    assert.equal((await call('POST', '/bulk-apply', b3)).statusCode, 200);
    assert.equal((await q('SELECT count(*)::int AS n FROM admin_cost_rates WHERE company_id=$1 AND previous_cost=2 AND batch_id IS NOT NULL', [co]))[0].n, 3, 'سُجّلت التكلفة السابقة');

    // 6) بالكيلو وبعملة أخرى مع مرشح المستودع: توب المستودع الثاني لا يتأثر
    const bKg = { selection: { ...sel([itB, c1]), warehouseId: wh }, cost: 4, basis: 'KG', currency: 'EGP', mode: 'MISSING_ONLY' };
    const kg = data<{ affectedRolls: number; kg: number; newValue: number }>(await call('POST', '/bulk-preview', bKg));
    assert.deepEqual([kg.affectedRolls, kg.kg, kg.newValue], [2, 80, 320]);
    assert.equal((await call('POST', '/bulk-apply', bKg)).statusCode, 200);
    // «جميع غير المسعّر» تلتقط ما بقي (توب المستودع الثاني)
    const bRest = { selection: { allUnpriced: true }, cost: 4, basis: 'KG', currency: 'EGP', mode: 'MISSING_ONLY' };
    const rest = data<{ affectedRolls: number; newValue: number }>(await call('POST', '/bulk-preview', bRest));
    assert.deepEqual([rest.affectedRolls, rest.newValue], [1, 100]);
    // تكلفة بالمتر على توب وزني (بلا أمتار) تُتخطّى ولا تُختلق
    const skip = data<{ affectedRolls: number; skippedNoQuantity: number }>(await call('POST', '/bulk-preview', { selection: { allUnpriced: true }, cost: 1, basis: 'METER', currency: 'USD', mode: 'MISSING_ONLY' }));
    assert.deepEqual([skip.affectedRolls, skip.skippedNoQuantity], [0, 1]);
    assert.equal((await call('POST', '/bulk-apply', bRest)).statusCode, 200);

    // 7) تطابق القيمة مع تفاصيل الجدول، والعملات منفصلة
    v = data<Val>(await call('GET', '/valuation'));
    const t = data<Tbl>(await call('GET', '/stock'));
    const sumBy = (cur: string) => Math.round(t.rows.reduce((s, r) => s + (r.costValue.find((c) => c.currency === cur)?.value ?? 0), 0) * 100) / 100;
    for (const c of v.costByCurrency) assert.equal(sumBy(c.currency), c.value, `تطابق ${c.currency}`);
    assert.equal(v.costByCurrency.find((c) => c.currency === 'USD')!.value, 3 * 100 * 2.5 + 2 * 50 * 3);
    assert.equal(v.costByCurrency.find((c) => c.currency === 'EGP')!.value, (40 + 40 + 25) * 4);
    assert.equal(v.unpricedRolls, 0);
    assert.equal(v.costCoveragePct, 100);
    assert.equal(t.warehouses.length, 2);

    // 8) سعر البيع مستقل عن التكلفة؛ الجنيه لا يُقارَن بالدولار دون سعر صرف تحليلي
    assert.equal(data<Val>(await call('GET', '/valuation')).comparable.rolls, 5, 'خامة ب بلا سعر بيع');
    const spr = await call('PUT', '/selling-prices', { items: [{ itemId: itB, price: 5 }] });
    assert.equal(spr.statusCode, 200, spr.body);
    v = data<Val>(await call('GET', '/valuation'));
    assert.equal(v.comparable.rolls, 5, 'بلا سعر صرف لا مقارنة بين عملتين');
    assert.equal(v.notConvertibleRolls, 3);
    const withFx = data<Val>(await call('GET', '/valuation?fx=EGP:50'));
    assert.equal(withFx.comparable.rolls, 8);
    assert.equal(withFx.notConvertibleRolls, 0);
    assert.equal(withFx.comparable.costUsd, 3 * 100 * 2.5 + 2 * 50 * 3 + (105 * 4) / 50);
    assert.equal(withFx.comparable.sellUsd, 3 * 100 * 10 + 2 * 50 * 10 + 105 * 5);
    assert.equal(withFx.costByCurrency.find((c) => c.currency === 'EGP')!.value, 420, 'سعر الصرف التحليلي لا يغيّر القيم الأصلية');
    assert.equal((await q('SELECT default_selling_price::float AS p FROM fabric_items WHERE id=$1', [itB]))[0].p, 5);
    assert.equal((await q('SELECT count(*)::int AS n FROM admin_cost_rates WHERE company_id=$1 AND unit_cost_per_meter=5', [co]))[0].n, 0, 'سعر البيع لم يغيّر أي تكلفة');
    assert.equal((await call('PUT', '/selling-prices', { items: [{ itemId: itB, price: 0 }] })).statusCode, 400);

    // 9) سجل الدفعات والمستخدم؛ لا تغيير في الأتواب ولا المحاسبة
    const logs = data<Array<{ kind: string; by: string | null; replaced: number }>>(await call('GET', '/batches'));
    assert.ok(logs.length >= 6 && logs.every((l) => l.by === 'owner'));
    assert.ok(logs.some((l) => l.kind === 'SELLING_PRICE') && logs.some((l) => l.replaced === 3));
    assert.equal(await snap(), before, 'لا تغيير في كميات الأتواب أو حالتها أو تكلفتها الرسمية');
    for (const tbl of ['sales_invoices', 'inventory_movements']) assert.equal((await q(`SELECT count(*)::int AS n FROM ${tbl} WHERE company_id=$1`, [co]))[0].n, 0, tbl);
    setPoolOverrideForTests(null);
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
