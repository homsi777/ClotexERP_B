import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** تكلفة افتراضية للأتواب الجديدة، استيراد Excel، سعر الصرف التحليلي، تحليل القيمة، السرية بالأدوار، وحجم بيانات فرع مصر. */
test('admin cost defaults at intake, excel import, analysis fx, valuation breakdowns, secrecy by role, Egypt-scale data', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'ad_' + randomUUID().replaceAll('-', '');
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

    const co = randomUUID(), owner = randomUUID(), acct = randomUUID(), mgr = randomUUID(), keeper = randomUUID();
    const whRaw = randomUUID(), whFin = randomUUID(), itA = randomUUID(), itB = randomUUID(), c1 = randomUUID(), c2 = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$5,'owner','x','admin',true),($2,$5,'acct','x','accountant',true),($3,$5,'mgr','x','admin',true),($4,$5,'keeper','x','warehouse',true)", [owner, acct, mgr, keeper, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name,fabric_stage) VALUES ($1,$3,'W1','خام','RAW'),($2,$3,'W2','جاهز','FINISHED')", [whRaw, whFin, co]);
    await q("INSERT INTO fabric_items(id,company_id,name,internal_code,is_active,default_selling_price) VALUES ($1,$3,'خامة أ','A1',true,10),($2,$3,'خامة ب','B2',true,6)", [itA, itB, co]);
    await q("INSERT INTO fabric_colors(id,company_id,name_ar,color_code) VALUES ($1,$3,'أحمر','R1'),($2,$3,'أزرق','B1')", [c1, c2, co]);
    let n = 0;
    const mkRoll = async (item: string, color: string | null, wh: string, m: number, extra = '') => {
      const id = randomUUID();
      await q(`INSERT INTO fabric_rolls(id,company_id,barcode,item_id,color_id,warehouse_id,length_m,status,entry_basis${extra ? ',' + extra.split('=')[0] : ''}) VALUES ($1,$2,$3,$4,$5,$6,$7,'AVAILABLE','LENGTH'${extra ? `,'${extra.split('=')[1]}'` : ''})`, [id, co, `N${++n}`, item, color, wh, m]);
      return id;
    };
    const { signAuthToken } = await import('../middleware/auth.js');
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = (id: string, role: string, plat: boolean) => signAuthToken({ sub: id, companyId: co, username: 'u', role, permissions: [], isPlatformAdmin: plat });
    const T = { owner: tok(owner, 'admin', true), acct: tok(acct, 'accountant', false), mgr: tok(mgr, 'admin', false), keeper: tok(keeper, 'warehouse', false) };
    const call = (method: 'GET' | 'POST' | 'PUT', path: string, payload?: unknown, as = T.owner) =>
      app.inject({ method, url: `/api/platform/admin-cost${path}${path.includes('?') ? '&' : '?'}branchId=${co}`, headers: { authorization: `Bearer ${as}` }, payload: payload as never });
    const data = <X,>(r: { json: () => { data: X } }) => r.json().data;
    const rateOf = async (rollId: string) => (await q("SELECT unit_cost_per_meter::float AS c, unit_basis AS b, currency_code AS cur, note FROM admin_cost_rates WHERE roll_id=$1 AND scope='ROLL' ORDER BY effective_from DESC, id LIMIT 1", [rollId]))[0] as { c: number; b: string; cur: string; note: string } | undefined;

    // ── 1) السرية: المحاسب ومدير الفرع ومسؤول المخزون لا يصلون إلى أي مسار تكلفة جديد ──
    const probes: Array<['GET' | 'POST' | 'PUT', string, unknown]> = [
      ['GET', '/stock', undefined], ['GET', '/valuation', undefined], ['GET', '/batches', undefined], ['GET', '/analysis-fx', undefined], ['GET', '/valuation-branches', undefined],
      ['PUT', '/analysis-fx', { rates: { EGP: 50 } }], ['PUT', '/defaults', { groups: [{ itemId: itA, colorId: c1 }], cost: 1, basis: 'METER', currency: 'USD', level: 'COLOR' }],
      ['POST', '/import-preview', { rows: [{ line: 1, itemCode: 'A1', cost: 1, currency: 'USD', unit: 'متر' }], target: 'DEFAULT', mode: 'MISSING_ONLY' }],
      ['POST', '/import-apply', { rows: [{ line: 1, itemCode: 'A1', cost: 1, currency: 'USD', unit: 'متر' }], target: 'DEFAULT', mode: 'MISSING_ONLY' }],
    ];
    for (const [who, tk] of [['محاسب', T.acct], ['مدير فرع', T.mgr], ['مسؤول مخزون', T.keeper]] as const) for (const [m, p, b] of probes) assert.equal((await call(m, p, b, tk)).statusCode, 403, `${who} ${p}`);
    // لا تفويض تلقائي لأحد
    assert.equal((await q('SELECT count(*)::int AS n FROM admin_cost_delegates WHERE company_id=$1', [co]))[0].n, 0);

    // ── 2) تكلفة افتراضية للأتواب الجديدة: لا تمسّ الموجود، وتُثبَّت عند الإدخال، والأولوية للون ثم الخامة ──
    const old1 = await mkRoll(itA, c1, whRaw, 100);
    const d1 = await call('PUT', '/defaults', { groups: [{ itemId: itA, colorId: c1 }], cost: 2, basis: 'METER', currency: 'USD', level: 'COLOR' });
    assert.equal(d1.statusCode, 200, d1.body);
    assert.equal(await rateOf(old1), undefined, 'التوب القديم لا يتأثر بالافتراضية');
    const new1 = await mkRoll(itA, c1, whRaw, 50);
    assert.deepEqual([(await rateOf(new1))!.c, (await rateOf(new1))!.b, (await rateOf(new1))!.cur, (await rateOf(new1))!.note], [2, 'METER', 'USD', 'default-at-intake']);
    // تغيير الافتراضية لاحقاً لا يغيّر التوب المُدخل سابقاً، والجديد يأخذ الجديدة
    await call('PUT', '/defaults', { groups: [{ itemId: itA, colorId: c1 }], cost: 3, basis: 'METER', currency: 'USD', level: 'COLOR' });
    assert.equal((await rateOf(new1))!.c, 2, 'تكلفة التوب المثبّتة لا تتغير');
    const new2 = await mkRoll(itA, c1, whRaw, 50);
    assert.equal((await rateOf(new2))!.c, 3);
    // أولوية: افتراضي اللون يتقدم على افتراضي الخامة؛ ولون بلا افتراضي يأخذ افتراضي الخامة
    await call('PUT', '/defaults', { groups: [{ itemId: itA, colorId: null }], cost: 9, basis: 'KG', currency: 'EGP', level: 'ITEM' });
    assert.equal((await rateOf(await mkRoll(itA, c1, whRaw, 10)))!.c, 3, 'اللون أولاً');
    const viaItem = await rateOf(await mkRoll(itA, c2, whRaw, 10));
    assert.deepEqual([viaItem!.c, viaItem!.b, viaItem!.cur], [9, 'KG', 'EGP'], 'ثم الخامة');
    // تاريخ بداية مستقبلي: لا يسري بعد
    await call('PUT', '/defaults', { groups: [{ itemId: itB, colorId: null }], cost: 4, basis: 'METER', currency: 'USD', level: 'ITEM', effectiveFrom: '2099-01-01' });
    assert.equal(await rateOf(await mkRoll(itB, c1, whRaw, 10)), undefined, 'افتراضية مستقبلية لا تسري اليوم');
    // قطعة مقصوصة ترث تكلفة الأصل لا الافتراضية
    const parent = await mkRoll(itA, c1, whRaw, 80);
    await call('POST', '/bulk-apply', { selection: { rollIds: [parent] }, cost: 7, basis: 'METER', currency: 'USD', mode: 'ALL' });
    const pieceId = randomUUID();
    await q("INSERT INTO fabric_rolls(id,company_id,barcode,item_id,color_id,warehouse_id,length_m,status,entry_basis,cut_from_roll_id) VALUES ($1,$2,'CUT1',$3,$4,$5,5,'SOLD','LENGTH',$6)", [pieceId, co, itA, c1, whRaw, parent]);
    assert.equal((await rateOf(pieceId))!.c, 7, 'القطعة المقصوصة ترث تكلفة الأصل');
    // الجدول يعرض التكلفة الافتراضية للأتواب الجديدة
    const t1 = data<{ rows: Array<{ itemId: string; colorId: string; defaultRate: { level: string; cost: number } | null }> }>(await call('GET', '/stock'));
    assert.deepEqual(t1.rows.find((r) => r.itemId === itA && r.colorId === c1)!.defaultRate && [t1.rows.find((r) => r.itemId === itA && r.colorId === c1)!.defaultRate!.level, t1.rows.find((r) => r.itemId === itA && r.colorId === c1)!.defaultRate!.cost], ['COLOR', 3]);
    // خيار «اعتماد للأتواب الجديدة» داخل التسعير الجماعي
    const bd = await call('POST', '/bulk-apply', { selection: { groups: [{ itemId: itB, colorId: c1 }] }, cost: 5, basis: 'METER', currency: 'TRY', mode: 'ALL', setAsDefault: { level: 'COLOR' } });
    assert.equal(bd.statusCode, 200, bd.body);
    assert.equal((await rateOf(await mkRoll(itB, c1, whRaw, 10)))!.cur, 'TRY', 'الخيار حفظ افتراضية سارية فوراً');

    // ── 3) سعر الصرف التحليلي: سجل بتاريخ ومستخدم، لا تأثير على المحاسبة ──
    const exBefore = (await q('SELECT count(*)::int AS n FROM exchange_rates WHERE company_id=$1', [co]))[0].n;
    assert.equal((await call('PUT', '/analysis-fx', { rates: { EGP: 50, TRY: 35, SYP: 13000 } })).statusCode, 200);
    assert.equal(data<{ saved: number }>(await call('PUT', '/analysis-fx', { rates: { EGP: 50 } })).saved, 0, 'لا سجل لقيمة لم تتغير');
    assert.equal(data<{ saved: number }>(await call('PUT', '/analysis-fx', { rates: { EGP: 52 } })).saved, 1);
    const fx = data<{ rates: Record<string, number>; details: Array<{ currency: string; setAt: string; by: string }> }>(await call('GET', '/analysis-fx'));
    assert.deepEqual(fx.rates, { EGP: 52, TRY: 35, SYP: 13000 });
    assert.ok(fx.details.every((d) => d.by === 'owner' && d.setAt), 'التاريخ والمستخدم');
    assert.equal((await q('SELECT count(*)::int AS n FROM admin_analysis_fx_rates WHERE company_id=$1', [co]))[0].n, 4);
    assert.equal((await q('SELECT count(*)::int AS n FROM exchange_rates WHERE company_id=$1', [co]))[0].n, exBefore, 'لا مساس بأسعار الصرف المحاسبية');
    assert.equal((await call('PUT', '/analysis-fx', { rates: { USD: 1 } })).statusCode, 400);
    const v0 = data<{ fx: { source: string; used: Record<string, number> } }>(await call('GET', '/valuation'));
    assert.deepEqual([v0.fx.source, v0.fx.used.EGP], ['stored', 52]);
    assert.equal(data<{ fx: { source: string } }>(await call('GET', '/valuation?fx=EGP:60')).fx.source, 'query');

    // ── 4) تحليل القيمة: الفرع/المستودع/الخامة/اللون/خام-جاهز/متاح-محجوز/لدى المصابغ/راكد، بلا احتساب مزدوج ──
    const rsv = await mkRoll(itB, c2, whFin, 30); await q("UPDATE fabric_rolls SET status='RESERVED' WHERE id=$1", [rsv]);
    const dyer = await mkRoll(itB, c2, whRaw, 40);
    assert.equal((await call('POST', '/bulk-apply', { selection: { rollIds: [dyer] }, cost: 8, basis: 'METER', currency: 'USD', mode: 'ALL' })).statusCode, 200);
    await q("UPDATE fabric_rolls SET status='AT_EXTERNAL_JOB' WHERE id=$1", [dyer]); // أُرسل للمصبغة وتكلفته محفوظة
    const old = await mkRoll(itB, c2, whFin, 20); await q("UPDATE fabric_rolls SET created_at=now()-interval '200 days' WHERE id=$1", [old]);
    type Brk = { label: string; key: string; rolls: number; excluded: { rolls: number } };
    type Val = { rolls: number; pricedRolls: number; breakdown: Record<string, Brk[]>; atDyers: { rolls: number; costByCurrency: Array<{ currency: string; value: number }> }; excluded: { rolls: number; meters: number; kg: number; noCost: number; noSellPrice: number; noFx: number }; comparable: { rolls: number; profit: number; marginPct: number; markupPct: number } };
    const v = data<Val>(await call('GET', '/valuation'));
    for (const dim of ['warehouse', 'item', 'color', 'status', 'stage', 'stagnant']) assert.equal(v.breakdown[dim].reduce((s, b) => s + b.rolls, 0), v.rolls, `كل بُعد يقسم المخزون نفسه دون تكرار: ${dim}`);
    assert.ok(v.breakdown.stage.some((b) => b.label === 'قماش خام') && v.breakdown.stage.some((b) => b.label === 'قماش جاهز'));
    assert.deepEqual(v.breakdown.status.map((b) => b.key).sort(), ['AVAILABLE', 'RESERVED']);
    assert.equal(v.breakdown.stagnant.find((b) => b.key === 'STAGNANT')!.rolls, 1, 'توب بلا حركة 200 يوم');
    assert.equal(v.atDyers.rolls, 1);
    assert.equal(v.atDyers.costByCurrency[0].value, 320, 'لدى المصابغ بتكلفته الموثوقة وبمعزل عن الإجمالي');
    const totalAvail = (await q("SELECT count(*)::int AS n FROM fabric_rolls WHERE company_id=$1 AND status IN ('AVAILABLE','RESERVED')", [co]))[0].n;
    assert.equal(v.rolls, totalAvail, 'المصابغ لا تدخل في إجمالي المتاح/المحجوز');
    assert.equal(v.excluded.rolls + v.comparable.rolls, v.rolls, 'المستبعد + المقارَن = كل المخزون (لا حساب مزدوج)');
    assert.ok(v.comparable.markupPct != null && v.comparable.marginPct != null, 'الهامش من البيع ونسبة الربح على التكلفة منفصلان');
    if (v.comparable.profit > 0) assert.notEqual(v.comparable.markupPct, v.comparable.marginPct);
    const brs = data<Array<{ branchId: string; rolls: number }>>(await call('GET', '/valuation-branches'));
    assert.ok(brs.some((b) => b.branchId === co && b.rolls === v.rolls));

    // ── 5) استيراد Excel: معاينة كاملة (صحيح/مرفوض/مكرر) ثم اعتماد دون مساس بالأتواب ──
    const target = await mkRoll(itB, c2, whRaw, 25); // B2 + لون B1
    const snapRolls = async () => JSON.stringify(await q("SELECT id, length_m::text, status, unit_cost::text, warehouse_id FROM fabric_rolls WHERE company_id=$1 AND barcode NOT LIKE 'S%' ORDER BY id", [co]));
    const before = await snapRolls();
    const rows = [
      { line: 2, itemCode: 'B2', colorCode: 'B1', cost: 1.5, currency: 'USD', unit: 'متر', sellPrice: 6.5 },
      { line: 3, itemCode: 'A1', barcode: (await q('SELECT barcode FROM fabric_rolls WHERE id=$1', [new2]))[0].barcode as string, cost: 4, currency: 'EGP', unit: 'كيلو' },
      { line: 4, itemCode: 'B2', colorCode: 'B1', cost: 1.5, currency: 'USD', unit: 'متر' },
      { line: 5, itemCode: 'ZZZ', cost: 1, currency: 'USD', unit: 'متر' },
      { line: 6, itemCode: 'A1', cost: 1, currency: 'XXX', unit: 'متر' },
      { line: 7, itemCode: 'A1', cost: 1, currency: 'USD', unit: 'لتر' },
      { line: 8, itemCode: 'A1', cost: 0, currency: 'USD', unit: 'متر' },
      { line: 9, itemCode: 'A1', sellPrice: 11 },
      { line: 10, itemCode: 'A1', colorCode: 'R1', sellPrice: 12 },
      { line: 11, itemCode: 'A1', barcode: 'NOPE', cost: 1, currency: 'USD', unit: 'متر' },
      { line: 12, itemCode: 'A1', colorCode: 'NOCOLOR', cost: 1, currency: 'USD', unit: 'متر' },
      { line: 13 },
    ];
    const ip = await call('POST', '/import-preview', { rows, target: 'BOTH', mode: 'ALL' });
    assert.equal(ip.statusCode, 200, ip.body);
    const pv = data<{ rows: Array<{ line: number; status: string; reason: string | null; affectedRolls: number }>; summary: { total: number; ok: number; rejected: number; duplicate: number; affectedRolls: number; priceUpdates: number } }>(ip);
    const st = Object.fromEntries(pv.rows.map((r) => [r.line, r.status]));
    assert.deepEqual(st, { 2: 'OK', 3: 'OK', 4: 'DUPLICATE', 5: 'REJECTED', 6: 'REJECTED', 7: 'REJECTED', 8: 'REJECTED', 9: 'OK', 10: 'REJECTED', 11: 'REJECTED', 12: 'REJECTED', 13: 'REJECTED' });
    assert.match(pv.rows.find((r) => r.line === 10)!.reason!, /متعارض/, 'سعر بيع متعارض لنفس الخامة');
    assert.equal(pv.summary.total, 12); assert.equal(pv.summary.duplicate, 1);
    assert.ok(pv.summary.affectedRolls >= 2);
    assert.equal((await q("SELECT count(*)::int AS n FROM admin_cost_rates_batches WHERE kind='IMPORT'"))[0].n, 0, 'المعاينة لا تحفظ');
    const ia = await call('POST', '/import-apply', { rows, target: 'BOTH', mode: 'ALL' });
    assert.equal(ia.statusCode, 200, ia.body);
    const ap = data<{ appliedRolls: number; defaultsSet: number; pricesUpdated: number }>(ia);
    assert.ok(ap.appliedRolls >= 2 && ap.defaultsSet >= 1);
    assert.equal(ap.pricesUpdated, 2, 'سعر البيع للخامتين A1 (سطر 9) وB2 (سطر 2)');
    assert.equal((await q('SELECT default_selling_price::float AS p FROM fabric_items WHERE id=$1', [itA]))[0].p, 11);
    assert.equal((await rateOf(target))!.c, 1.5, 'توب B2/B1 سُعِّر من سطر المجموعة');
    assert.equal(await snapRolls(), before, 'الاستيراد لا يغيّر كميات الأتواب أو حالتها أو تكلفتها الرسمية أو مستودعها');
    assert.equal((await call('POST', '/import-apply', { rows: [{ line: 1 }], target: 'BOTH', mode: 'ALL' })).statusCode, 400, 'لا سجلات صالحة');

    // ── 6) حجم مماثل لفرع مصر: ~4100 توب، 150 خامة × ألوان: صحة الأرقام وزمن الاستجابة ──
    await q("INSERT INTO fabric_items(id,company_id,name,internal_code,is_active,default_selling_price) SELECT gen_random_uuid(),$1,'خامة '||g,'X'||g,true,CASE WHEN g%3=0 THEN NULL ELSE 5+g%7 END FROM generate_series(1,148) g", [co]);
    await q("INSERT INTO fabric_colors(id,company_id,name_ar,color_code) SELECT gen_random_uuid(),$1,'لون '||g,'XC'||g FROM generate_series(1,12) g", [co]);
    await q(`INSERT INTO fabric_rolls(id,company_id,barcode,item_id,color_id,warehouse_id,length_m,status,entry_basis)
             SELECT gen_random_uuid(),$1,'S'||g,(SELECT id FROM fabric_items WHERE company_id=$1 AND internal_code='X'||(1+g%148)),(SELECT id FROM fabric_colors WHERE company_id=$1 AND color_code='XC'||(1+g%12)),
                    CASE WHEN g%2=0 THEN $2::uuid ELSE $3::uuid END, 20+g%80, 'AVAILABLE','LENGTH' FROM generate_series(1,4100) g`, [co, whRaw, whFin]);
    const t0 = Date.now();
    const big = data<Val>(await call('GET', '/valuation'));
    const tbl = data<{ rows: unknown[]; truncated: boolean }>(await call('GET', '/stock'));
    const ms = Date.now() - t0;
    console.log(`# perf: valuation+table على ${big.rolls} توب = ${ms}ms`);
    assert.ok(big.rolls >= 4100 && tbl.rows.length > 400, `rows ${tbl.rows.length}`);
    assert.ok(ms < 8000, `زمن الاستجابة ${ms}ms`);
    assert.equal(big.rolls, (await q("SELECT count(*)::int AS n FROM fabric_rolls WHERE company_id=$1 AND status IN ('AVAILABLE','RESERVED')", [co]))[0].n);
    // تسعير جماعي واسع: كل غير المسعّر بتكلفة، والقيمة تطابق SQL مباشرة
    const prevAll = data<{ affectedRolls: number; newValue: number }>(await call('POST', '/bulk-preview', { selection: { allUnpriced: true }, cost: 1.25, basis: 'METER', currency: 'USD', mode: 'MISSING_ONLY' }));
    const sqlSum = (await q(`SELECT count(*)::int AS n, round(sum(length_m*1.25)::numeric,2)::float AS v FROM fabric_rolls r WHERE company_id=$1 AND status IN ('AVAILABLE','RESERVED') AND length_m>0 AND NOT EXISTS (SELECT 1 FROM admin_cost_rates a WHERE a.scope='ROLL' AND a.roll_id=r.id)`, [co]))[0];
    assert.deepEqual([prevAll.affectedRolls, prevAll.newValue], [sqlSum.n, sqlSum.v], 'المعاينة تطابق SQL المباشر');
    const applyAll = await call('POST', '/bulk-apply', { selection: { allUnpriced: true }, cost: 1.25, basis: 'METER', currency: 'USD', mode: 'MISSING_ONLY' });
    assert.equal(applyAll.statusCode, 200, applyAll.body);
    const after = data<Val>(await call('GET', '/valuation'));
    assert.ok(after.pricedRolls >= big.pricedRolls + sqlSum.n - 5);
    setPoolOverrideForTests(null);
    await app.close();
  } finally {
    setPoolOverrideForTests(null);
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
