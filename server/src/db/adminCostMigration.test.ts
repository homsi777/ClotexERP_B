import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** ترقية 216 و217 على بيانات قائمة: الأتواب المسعّرة بتكلفة خامة/لون عائمة تُثبَّت، وغير المسعّرة تبقى كما هي، ولا تتغير الكميات. */
test('migrations 216/217 upgrade existing data: freeze floating defaults, never invent costs', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'mg_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    const run = async (f: string) => db.query(await readFile(new URL(f, dir), 'utf8'));
    for (const f of files.filter((x) => x < '216')) await run(f);
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const co = randomUUID(), wh = randomUUID(), it = randomUUID(), itNo = randomUUID(), c1 = randomUUID(), r1 = randomUUID(), r2 = randomUUID(), r3 = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W','م')", [wh, co]);
    await q("INSERT INTO fabric_items(id,company_id,name,internal_code,is_active) VALUES ($1,$3,'مسعّرة','P1',true),($2,$3,'بلا تكلفة','P2',true)", [it, itNo, co]);
    await q("INSERT INTO fabric_colors(id,company_id,name_ar,color_code) VALUES ($1,$2,'أحمر','R1')", [c1, co]);
    await q("INSERT INTO fabric_rolls(id,company_id,barcode,item_id,color_id,warehouse_id,length_m,status,unit_cost) VALUES ($1,$4,'A1',$5,$6,$7,50,'AVAILABLE',3),($2,$4,'A2',$5,$6,$7,60,'AVAILABLE',3),($3,$4,'A3',$8,$6,$7,70,'AVAILABLE',3)", [r1, r2, r3, co, it, c1, wh, itNo]);
    // نموذج قديم: تكلفة خامة/لون سارية تسعّر الأتواب الموجودة ديناميكياً
    await q("INSERT INTO admin_cost_rates(company_id,scope,item_id,color_id,unit_cost_per_meter,currency_code) VALUES ($1,'ITEM_COLOR',$2,$3,4,'USD')", [co, it, c1]);
    const before = JSON.stringify(await q('SELECT id, length_m::text, status, unit_cost::text FROM fabric_rolls ORDER BY id'));
    await run('216_admin_cost_bulk.sql');
    await run('217_admin_cost_defaults_fx.sql');
    const frozen = await q("SELECT roll_id, unit_cost_per_meter::float AS c, note FROM admin_cost_rates WHERE scope='ROLL' ORDER BY roll_id");
    assert.deepEqual(frozen.map((r) => r.roll_id).sort(), [r1, r2].sort(), 'المسعّرة اليوم تُثبَّت');
    assert.ok(frozen.every((r) => r.c === 4 && r.note === 'frozen-from-default'));
    assert.equal((await q("SELECT count(*)::int AS n FROM admin_cost_rates WHERE roll_id=$1", [r3]))[0].n, 0, 'غير المسعّر يبقى بلا تكلفة (لا تُختلق)');
    assert.equal(JSON.stringify(await q('SELECT id, length_m::text, status, unit_cost::text FROM fabric_rolls ORDER BY id')), before, 'الترحيل لا يغيّر الأتواب');
    // الترحيلات قابلة لإعادة التشغيل دون تكرار التثبيت
    await run('217_admin_cost_defaults_fx.sql');
    assert.equal((await q("SELECT count(*)::int AS n FROM admin_cost_rates WHERE scope='ROLL'"))[0].n, 2);
    // بعد الترقية: توب جديد يأخذ الافتراضية السارية، وتغيير الافتراضية لا يغيّر القديم
    await q("INSERT INTO fabric_rolls(id,company_id,barcode,item_id,color_id,warehouse_id,length_m,status) VALUES ($1,$2,'A4',$3,$4,$5,10,'AVAILABLE')", [randomUUID(), co, it, c1, wh]);
    assert.equal((await q("SELECT count(*)::int AS n FROM admin_cost_rates WHERE scope='ROLL' AND note='default-at-intake'"))[0].n, 1);
    await q("INSERT INTO admin_cost_rates(company_id,scope,item_id,color_id,unit_cost_per_meter,currency_code) VALUES ($1,'ITEM_COLOR',$2,$3,9,'USD')", [co, it, c1]);
    assert.equal((await q("SELECT unit_cost_per_meter::float AS c FROM admin_cost_rates WHERE scope='ROLL' AND roll_id=$1", [r1]))[0].c, 4, 'تغيير الافتراضية لا يغيّر الأتواب القديمة');
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
