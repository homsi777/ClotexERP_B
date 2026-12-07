import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('stock import item matching: a shared generic code (DYED) never merges differently named fabrics', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.port, '55483');
  assert.equal(url.pathname, '/clotex_manufacturing_test');
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'sitem_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    const { ensureItem } = await import('./stockImportJobService.js');
    const client = db as unknown as import('pg').PoolClient;
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const company = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'SI','si test')", [company]);
    const existing = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'DYED','DYED','RANKLI SLUP') RETURNING id", [company]))[0].id as string;
    const row = (name: string, code: string) => ({ materialName: name, materialCode: code, matchByCode: code, resolvedInternalCode: code, unit: 'meter' }) as never;

    // 1) كود عام مشترك + اسم مختلف ← خامة جديدة باسم الملف
    const masimo = await ensureItem(client, company, null, row('MASIMO', 'DYED'), 1);
    assert.equal(masimo.created, true);
    assert.notEqual(masimo.id, existing, 'must not collapse into RANKLI SLUP');
    assert.equal((await q('SELECT name FROM fabric_items WHERE id=$1', [masimo.id]))[0].name, 'MASIMO');
    // 2) نفس الصف ثانية ← نفس خامة MASIMO (لا تكرار)
    const again = await ensureItem(client, company, null, row('masimo', 'DYED'), 2);
    assert.deepEqual([again.id, again.created], [masimo.id, false]);
    // 3) الاسم والكود يطابقان الخامة الأصلية ← تلك الخامة
    assert.equal((await ensureItem(client, company, null, row('Rankli Slup', 'DYED'), 3)).id, existing);
    // 4) خامة ثانية بنفس الكود العام ← خامة ثالثة مستقلة
    const third = await ensureItem(client, company, null, row('SATIN', 'DYED'), 4);
    assert.ok(third.created && ![existing, masimo.id].includes(third.id));
    // 5) كود تصميم فريد (5114) لا يدمج خامة باسم مختلف: الهوية = الاسم + الكود (قرار الإدارة)
    const asya = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'5114','5114','asya') RETURNING id", [company]))[0].id as string;
    assert.equal((await ensureItem(client, company, null, row('asya', '5114'), 5)).id, asya);
    const asyaBlue = await ensureItem(client, company, null, row('asya blue', '5114'), 6);
    assert.equal(asyaBlue.created, true);
    assert.notEqual(asyaBlue.id, asya);
    const blueRow = (await q('SELECT internal_code, supplier_code FROM fabric_items WHERE id=$1', [asyaBlue.id]))[0];
    assert.equal(blueRow.supplier_code, '5114', 'الكود التجاري يبقى كما في الملف');
    assert.notEqual(blueRow.internal_code, '5114', 'internal_code تقني فريد');

    // 6) ملف CLOTEX: COMO/1001 و POPLIN 50*50/1001 خامتان مستقلتان، وتكرار الصف لا يكرّر
    const como = await ensureItem(client, company, null, row('COMO', '1001'), 7);
    const poplin = await ensureItem(client, company, null, row('POPLIN 50*50', '1001'), 8);
    assert.ok(como.created && poplin.created && como.id !== poplin.id);
    assert.deepEqual((await ensureItem(client, company, null, row('como', '1001'), 9)), { id: como.id, created: false });
    assert.deepEqual((await ensureItem(client, company, null, row('Poplin 50*50', '1001'), 10)), { id: poplin.id, created: false });
    // D3/D5/D6 المشتركة بين خامات مختلفة
    const d3a = await ensureItem(client, company, null, row('MUSSOLINE YARN DYED', 'D3'), 11);
    const d3b = await ensureItem(client, company, null, row('موسكو مطرز', 'D3'), 12);
    assert.notEqual(d3a.id, d3b.id);

    // 7) الألوان: الاسم + الكود معاً؛ «بيج/V2» ≠ «بيج/V3»، والصف المكرر يعيد اللون نفسه، وكود الملف لا يُستبدل
    const { resolveFabricColorForImport } = await import('../utils/importColorResolver.js');
    const col = (name: string, code: string) => resolveFabricColorForImport(client, company, { colorName: name, colorCode: code }, { createIfMissing: true });
    const beige2 = await col('بيج', 'V2');
    const beige3 = await col('بيج', 'V3');
    assert.ok(beige2.created && beige3.created && beige2.id !== beige3.id);
    assert.deepEqual(await col('بيج', 'v2'), { id: beige2.id, created: false });
    assert.deepEqual(await col('بيج', 'V3'), { id: beige3.id, created: false });
    assert.equal((await q('SELECT color_code FROM fabric_colors WHERE id=$1', [beige3.id]))[0].color_code, 'V3');

    // 8) مسار فواتير المشتريات/الاستلام الخارجي: findOrCreateColor بالاسم+الكود أيضاً (كان بالكود وحده ثم بالاسم وحده)
    const { findOrCreateColor } = await import('./purchaseInvoiceService.js');
    const red = await findOrCreateColor(client, company, 'أحمر', 'R1');
    const wine = await findOrCreateColor(client, company, 'نبيتي', 'R1'); // نفس الكود، لون مختلف ← لون مستقل
    const red2 = await findOrCreateColor(client, company, 'أحمر', 'R2');  // نفس الاسم، كود مختلف ← لون مستقل
    assert.ok(red && wine && red2 && new Set([red, wine, red2]).size === 3);
    assert.equal(await findOrCreateColor(client, company, 'أحمر', 'r1'), red);

    // 9) قاعدة الشجرة عند الإدخال: ضمن الخامة لكل لون كود واحد، ولكل كود لون واحد. لا يُنشأ تعارض جديد.
    const { findColorConflictForItem } = await import('../utils/classificationConflict.js');
    const whId = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W1','w') RETURNING id", [company]))[0].id;
    const itemC = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'MOS-2601','2601','MOSOLIN LINEN') RETURNING id", [company]))[0].id;
    const cV1 = (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,'بيج','V1') RETURNING id", [company]))[0].id;
    await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m) VALUES ($1,'CF1',$2,$3,$4,10)", [company, itemC, cV1, whId]);
    assert.equal(await findColorConflictForItem(client, company, itemC, 'بيج', 'V1'), null, 'نفس الزوج: لا تعارض');
    assert.match((await findColorConflictForItem(client, company, itemC, 'بيج', 'V4')) ?? '', /لكل لون كود واحد/);
    assert.match((await findColorConflictForItem(client, company, itemC, 'أصفر', 'V1')) ?? '', /لا يجوز استخدامه/);
    assert.equal(await findColorConflictForItem(client, company, itemC, 'أصفر', 'V4'), null, 'لون وكود جديدان');
    assert.equal(await findColorConflictForItem(client, company, itemC, 'بيج', ''), null, 'بلا كود: لا ادّعاء');
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
