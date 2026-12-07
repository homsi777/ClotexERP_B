import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('دمج خامتين مختلفتين: معاينة، نقل كامل، إضافة الناقص دون تكرار، حفظ البيانات، وتراجع', { skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1' }, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'mf_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { mergeDefinitions, previewMerge, undoOperation } = await import('./fabricTaxonomyService.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'MF','m')", [co]);
    const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W','w') RETURNING id", [co]))[0].id;
    const item = async (code: string, name: string) => (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,$2,$2,$3) RETURNING id", [co, code, name]))[0].id as string;
    const color = async (n: string, c: string) => (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,$2,$3) RETURNING id", [co, n, c]))[0].id as string;
    const variant = async (it: string, cl: string, code: string) => (await q("INSERT INTO fabric_item_variants(company_id,item_id,color_id,variant_code) VALUES ($1,$2,$3,$4) RETURNING id", [co, it, cl, code]))[0].id as string;
    // خامتان باسمين وكودين مختلفين؛ لون مشترك مطابق (أسود/V1) ولون خاص بالمصدر (أحمر/V2)
    const src = await item('1300', 'COMO OLD'), tgt = await item('261300', 'COMO');
    const black = await color('أسود', 'V1'), red = await color('أحمر', 'V2');
    await variant(tgt, black, 'T-V1'); await variant(src, black, 'S-V1'); await variant(src, red, 'S-V2');
    const roll = async (bc: string, it: string, cl: string, len: number, cost: number, basis = 'LENGTH') => (await q(
      `INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m,unit_cost,currency_code,status,entry_basis,lot_no) VALUES ($1,$2,$3,$4,$5,$6,$7,'USD','AVAILABLE',$8,'L1') RETURNING id`,
      [co, bc, it, cl, wh, len, cost, basis]))[0].id as string;
    await roll('T-1', tgt, black, 100, 2);
    const s1 = await roll('S-1', src, black, 50, 3), s2 = await roll('S-2', src, red, 40, 4), s3 = await roll('S-3', src, red, 12.5, 5, 'WEIGHT');
    await q(`INSERT INTO inventory_roll_reservations(company_id,roll_id,reference_type,reference_id,reference_no) VALUES ($1,$2,'DRAFT_SALE',$3,'D1')`, [co, s2, randomUUID()]);
    await q(`INSERT INTO inventory_movements(company_id,roll_id,movement_type,to_warehouse_id,new_status,length_delta_m) VALUES ($1,$2,'OPENING',$3,'AVAILABLE',50)`, [co, s1, wh]);
    const snap = async () => q(`SELECT barcode,length_m::text,unit_cost::text,warehouse_id,status,entry_basis,lot_no FROM fabric_rolls WHERE barcode LIKE 'S-%' ORDER BY barcode`);
    const before = await snap();
    const mvBefore = (await q('SELECT count(*)::int n FROM inventory_movements'))[0].n;
    const colorsBefore = (await q('SELECT count(*)::int n FROM fabric_colors'))[0].n;

    // المعاينة (قراءة فقط)
    const p = await previewMerge(db as never, { companyId: co, entity: 'item', sourceId: src, targetId: tgt });
    assert.deepEqual({ rolls: p.rolls, meters: p.meters, kg: p.kg }, { rolls: 3, meters: 90, kg: 12.5 });
    assert.deepEqual(p.unifiedColors, ['أسود / V1']); assert.deepEqual(p.addedColors, ['أحمر / V2']); assert.equal(p.conflict, null);
    assert.equal((await q('SELECT count(*)::int n FROM fabric_rolls WHERE item_id=$1', [src]))[0].n, 3, 'المعاينة لا تغيّر شيئاً');

    const res = await mergeDefinitions(db as never, { companyId: co, userId: null, entity: 'item', sourceId: src, targetId: tgt, reason: 'دمج', requestKey: 'mf-merge-0001' });
    assert.equal(res.summary.movedRolls, 3);
    assert.equal((await q('SELECT count(*)::int n FROM fabric_rolls WHERE item_id=$1', [tgt]))[0].n, 4);
    assert.equal((await q('SELECT count(*)::int n FROM fabric_colors'))[0].n, colorsBefore, 'لا تعريفات لون مكررة');
    const tv = await q('SELECT color_id, count(*)::int n FROM fabric_item_variants WHERE item_id=$1 GROUP BY 1', [tgt]);
    assert.equal(tv.length, 2); assert.ok(tv.every((r: { n: number }) => r.n === 1), 'بلا تكرار تصنيفات فرعية');
    assert.deepEqual(await snap(), before, 'الباركودات والكميات والتكاليف والمستودعات والحالة والوحدة واللوط لم تتغير');
    assert.equal((await q('SELECT count(*)::int n FROM inventory_movements'))[0].n, mvBefore, 'الحركات السابقة محفوظة');
    assert.equal((await q('SELECT count(*)::int n FROM inventory_roll_reservations WHERE roll_id=$1 AND released_at IS NULL', [s2]))[0].n, 1, 'الحجز محفوظ');
    void s3;

    // التراجع الآمن
    await undoOperation(db as never, co, res.operationId, null);
    assert.equal((await q('SELECT count(*)::int n FROM fabric_rolls WHERE item_id=$1', [src]))[0].n, 3, 'عاد التصنيف الأصلي');
    assert.equal((await q('SELECT is_active FROM fabric_items WHERE id=$1', [src]))[0].is_active, true);
    assert.deepEqual(await snap(), before);
  } finally { await db.query('ROLLBACK').catch(() => undefined); await db.end(); }
});
