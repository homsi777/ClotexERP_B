import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('taxonomy cleanup: removes only confirmed stale codes/items/tree nodes; preserves prepared & used; rolls untouched', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'tc_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { runTaxonomyCleanup, restoreTaxonomyCleanup } = await import('./taxonomyCleanupService.js');
    const client = db as unknown as import('pg').PoolClient;
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    await q("SELECT set_config('app.taxonomy_bulk','on',true)");
    const co = randomUUID(), other = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'E','مصر'),($2,'T','تركيا')", [co, other]);
    const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W','w') RETURNING id", [co]))[0].id;
    const item = async (name: string, internal: string, sup: string | null, active = true, c = co) => (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name,is_active,fabric_stage) VALUES ($1,$2,$3,$4,$5,'FINISHED') RETURNING id", [c, internal, sup, name, active]))[0].id as string;
    const color = async (n: string, code: string, active = true, c = co) => (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code,is_active) VALUES ($1,$2,$3,$4) RETURNING id", [c, n, code, active]))[0].id as string;
    const variant = async (it: string, cl: string, vc: string, c = co) => (await q("INSERT INTO fabric_item_variants(company_id,item_id,color_id,variant_code) VALUES ($1,$2,$3,$4) RETURNING id", [c, it, cl, vc]))[0].id as string;
    const roll = async (bc: string, it: string, cl: string, v: string | null) => (await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,variant_id,warehouse_id,length_m,status) VALUES ($1,$2,$3,$4,$5,$6,10,'AVAILABLE') RETURNING id", [co, bc, it, cl, v, wh]))[0].id as string;

    const A = await item('GABARDEEN POPLIN', 'IMP-GABARDEEN-POPLIN-264400', '264400');
    const cafe3 = await color('كافيه', 'V3'), cafe1002 = await color('كافيه', 'V1002', false), red = await color('احمر', 'V9'), blk = await color('اسود', 'V1000', false);
    const vCafe3 = await variant(A, cafe3, 'A-V3'); await variant(A, cafe1002, 'A-V1002'); await variant(A, red, 'A-V9'); await variant(A, blk, 'A-V1000');
    const r1 = await roll('R1', A, cafe3, vCafe3);
    // خامة قديمة (4400): فقدت أتوابها بعملية نقل معتمدة ولا مراجع
    const OLD = await item('GABARDEEN POPLIN', '4400', '4400', false);
    const oldColor = await color('زيتي', 'V4'); await variant(OLD, oldColor, 'O-V4');
    const op = (await q("INSERT INTO taxonomy_operations(company_id,op_type,request_key,reason) VALUES ($1,'MOVE_ROLLS','mv1','x') RETURNING id", [co]))[0].id;
    await q("INSERT INTO taxonomy_operation_rolls(operation_id,roll_id,barcode,before_item_id,after_item_id) VALUES ($1,$2,'GONE',$3,$4)", [op, randomUUID(), OLD, A]);
    // خامة مجهَّزة للكارتيلات: فارغة لكن لم تكن مصدر نقل ← تُحفظ
    const PREP = await item('NEW CART', '9999', '9999'); await variant(PREP, await color('ازرق', 'V1'), 'P-V1');
    // لون بكودين كلاهما مستعمل ← مراجعة فقط
    const B = await item('TWOUSED', '5', '5');
    const x1 = await color('اخضر', 'V1'), x2 = await color('اخضر', 'V2');
    const vx1 = await variant(B, x1, 'B-V1'), vx2 = await variant(B, x2, 'B-V2');
    await roll('R2', B, x1, vx1); await roll('R3', B, x2, vx2);
    // شركة أخرى لا تُمس
    const T = await item('GABARDEEN POPLIN', 'IMP-GABARDEEN-POPLIN-264400', '264400', true, other);
    await variant(T, await color('كافيه', 'V1002', false, other), 'T-V1002', other);

    // الشجرة
    const cat = async (parent: string | null, name: string, c = co) => (await q("INSERT INTO fabric_categories(company_id,parent_id,code,name) VALUES ($1,$2,$3,$4) RETURNING id", [c, parent, name + Math.random(), name]))[0].id as string;
    const l1 = await cat(null, 'GABARDEEN POPLIN');
    const d264 = await cat(l1, '264400'), d4400 = await cat(l1, '4400'), dImp = await cat(l1, 'IMP-GABARDEEN-POPLIN-264400');
    const cafe = await cat(d264, 'كافيه'); const cafeV1 = await cat(cafe, 'V1'), cafeV3 = await cat(cafe, 'V3');
    const cafeImp = await cat(dImp, 'كافيه'); await cat(cafeImp, 'V3');
    const zy = await cat(d4400, 'زيتي'); await cat(zy, 'V4');
    const redL3 = await cat(d264, 'احمر'); await cat(redL3, 'V9');
    const tw = await cat(null, 'TWOUSED'); const tw5 = await cat(tw, '5'); const gr = await cat(tw5, 'اخضر'); await cat(gr, 'V1'); await cat(gr, 'V2');
    const otherL1 = await cat(null, 'GABARDEEN POPLIN', other); const oImp = await cat(otherL1, 'IMP-GABARDEEN-POPLIN-264400', other);

    const before = (await q('SELECT count(*)::int n, sum(length_m)::float m FROM fabric_rolls'))[0];
    const snap = async () => (await q(`SELECT (SELECT md5(string_agg(t::text,'|' ORDER BY id)) FROM fabric_items t WHERE company_id=$1) i,
      (SELECT md5(string_agg(t::text,'|' ORDER BY id)) FROM fabric_item_variants t WHERE company_id=$1) v,
      (SELECT md5(string_agg(t::text,'|' ORDER BY id)) FROM fabric_colors t WHERE company_id=$1) c,
      (SELECT md5(string_agg(t::text,'|' ORDER BY id)) FROM fabric_categories t WHERE company_id=$1) k,
      (SELECT md5(string_agg(t::text,'|' ORDER BY id)) FROM fabric_rolls t WHERE company_id=$1) r`, [co]))[0];
    const original = await snap();
    await q('SAVEPOINT s1');
    const prev = await runTaxonomyCleanup(client, { companyId: co, userId: null, requestKey: 'k-prev', reason: 'اختبار', wrongColorCodes: ['V1000', 'V1001', 'V1002'] }, true);
    await q('ROLLBACK TO SAVEPOINT s1');
    assert.ok(prev.counts.itemsRemoved >= 1);
    assert.equal((await q('SELECT count(*)::int n FROM fabric_items WHERE id=$1', [OLD]))[0].n, 1, 'المعاينة لا تحذف شيئاً بعد التراجع');

    const rep = await runTaxonomyCleanup(client, { companyId: co, userId: null, requestKey: 'k-apply', reason: 'اختبار', wrongColorCodes: ['V1000', 'V1001', 'V1002'] }, false);
    const has = async (t: string, id: string) => (await q(`SELECT count(*)::int n FROM ${t} WHERE id=$1`, [id]))[0].n === 1;
    // متغيّرات
    assert.equal((await q("SELECT count(*)::int n FROM fabric_item_variants WHERE item_id=$1 AND variant_code IN ('A-V1002','A-V1000')", [A]))[0].n, 0, 'كود زائد فارغ + V1000 فارغ حُذفا');
    assert.equal((await q("SELECT count(*)::int n FROM fabric_item_variants WHERE item_id=$1 AND variant_code IN ('A-V3','A-V9')", [A]))[0].n, 2, 'المستعمل واللون ذو الكود الواحد الفارغ يبقيان');
    // خامة قديمة محذوفة، المجهَّزة باقية
    assert.equal(await has('fabric_items', OLD), false);
    assert.equal(await has('fabric_items', PREP), true, 'خامة مجهَّزة للكارتيلات تبقى');
    assert.equal(await has('fabric_items', A), true);
    // لونان مستعملان ← لا حذف
    assert.equal((await q("SELECT count(*)::int n FROM fabric_item_variants WHERE item_id=$1", [B]))[0].n, 2);
    assert.ok(rep.review.some((x) => x.kind === 'MULTI_CODE_MULTI_USED'));
    // الشجرة
    assert.equal(await has('fabric_categories', d4400), false, 'دسان 4400 القديم');
    assert.equal(await has('fabric_categories', dImp), false, 'دسان IMP- المكرر');
    assert.equal(await has('fabric_categories', cafeV1), false, 'V1 الفارغ تحت كافيه');
    assert.equal(await has('fabric_categories', cafeV3), true);
    assert.equal(await has('fabric_categories', d264), true); assert.equal(await has('fabric_categories', redL3), true, 'لون بكود واحد يبقى');
    assert.equal((await q('SELECT count(*)::int n FROM fabric_categories WHERE parent_id=$1', [gr]))[0].n, 2, 'كودان مستعملان يبقيان');
    // الشركة الأخرى والأتواب
    assert.equal(await has('fabric_items', T), true); assert.equal(await has('fabric_categories', oImp), true);
    const after = (await q('SELECT count(*)::int n, sum(length_m)::float m FROM fabric_rolls'))[0];
    assert.deepEqual(after, before, 'الأتواب لم تتغير');
    assert.ok((await q('SELECT count(*)::int n FROM taxonomy_cleanup_archive WHERE operation_id=$1', [rep.operationId]))[0].n >= 6, 'أرشيف لقطات');
    assert.equal((await q("SELECT count(*)::int n FROM taxonomy_operations WHERE op_type='CLEANUP_TAXONOMY' AND request_key='k-apply'"))[0].n, 1);
    assert.equal(r1.length > 0, true);
    // الاستعادة الفعلية: كل المحذوف يعود كما كان تماماً (صفوف مطابقة بالمعرّفات)
    assert.notDeepEqual(await snap(), original);
    const restored = await restoreTaxonomyCleanup(client, co, rep.operationId!);
    assert.ok(restored.item >= 1 && restored.category >= 1 && restored.variant >= 1);
    const back = await snap();
    assert.deepEqual({ ...back, r: undefined }, { ...original, r: undefined }, 'الجداول عادت مطابقة للأصل');
    assert.equal(back.r, original.r, 'الأتواب لم تُمس');
    // تكرار نفس المفتاح مرفوض
    await assert.rejects(runTaxonomyCleanup(client, { companyId: co, userId: null, requestKey: 'k-apply', reason: 'x' }, false), /نُفّذ سابقاً/);
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
