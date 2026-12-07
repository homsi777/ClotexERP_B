import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { suggestQty } from './rollUnitChangeService.js';

test('suggestQty: كغ من الوزن المسجّل، ومتر من الطول المرجعي أو التقدير', () => {
  const base = { length_m: 100, actual_weight_kg: 18, calculated_weight_kg: null, reference_length_m: null, width_cm: 150, gsm: 120 };
  assert.equal(suggestQty('KG', base), 18);
  assert.equal(suggestQty('KG', { ...base, actual_weight_kg: null }), null);
  assert.equal(suggestQty('METER', { ...base, length_m: 18, reference_length_m: 100 }), 100);
  assert.equal(suggestQty('METER', { ...base, length_m: 18 }), 100); // 18000/(120*1.5)
});

test('تغيير وحدة التوب: معاينة/تنفيذ/موانع/تراجع على قاعدة محلية', { skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1' }, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'ru_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { previewUnitChange, applyUnitChange, undoUnitChange } = await import('./rollUnitChangeService.js');
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'RU','ru')", [co]);
    const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W','w') RETURNING id", [co]))[0].id;
    const item = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name,default_selling_price) VALUES ($1,'X1','X1','ITEM',10) RETURNING id", [co]))[0].id;
    const mk = async (bc: string, len: number, kg: number | null, cost = 2) => (await q(
      `INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,actual_weight_kg,unit_cost,currency_code,width_cm,gsm) VALUES ($1,$2,$3,$4,$5,$6,$7,'USD',150,120) RETURNING id`,
      [co, bc, item, wh, len, kg, cost]))[0].id;
    const a = await mk('A1', 100, 18);          // 100 م / 18 كغ، تكلفة 2 → قيمة 200
    const noW = await mk('A2', 50, null);       // بلا وزن → مانع
    const res = await mk('A3', 40, 7);          // سيُحجز → مانع
    await q(`INSERT INTO inventory_roll_reservations(company_id,roll_id,reference_type,reference_id,reference_no) VALUES ($1,$2,'DRAFT_SALE',$3,'D1')`, [co, res, randomUUID()]);

    const pv = await previewUnitChange(db as never, { companyId: co, rollIds: [a, noW, res], targetUnit: 'KG' });
    const ra = pv.rows.find((r) => r.rollId === a)!;
    assert.equal(ra.newQty, 18); assert.equal(ra.totalValue, 200); assert.equal(ra.newUnitCost, 11.1111); assert.equal(ra.blockers.length, 0);
    assert.ok(pv.rows.find((r) => r.rollId === noW)!.blockers.length);
    assert.ok(pv.rows.find((r) => r.rollId === res)!.blockers.some((b) => b.includes('محجوز')));

    // تنفيذ مع موانع ⇒ يُرفض كاملاً
    await assert.rejects(applyUnitChange(db as never, { companyId: co, userId: null, rollIds: [a, res], targetUnit: 'KG', reason: 'اختبار', requestKey: 'k-blocked-1' }), /موانع/);
    assert.equal(Number((await q('SELECT length_m FROM fabric_rolls WHERE id=$1', [a]))[0].length_m), 100);

    // تعديل الكمية قبل التأكيد: 17.5 كغ
    const done = await applyUnitChange(db as never, { companyId: co, userId: null, rollIds: [a], targetUnit: 'KG', overrides: { [a]: 17.5 }, reason: 'اختبار', requestKey: 'k-apply-0001' });
    const after = (await q('SELECT * FROM fabric_rolls WHERE id=$1', [a]))[0];
    assert.equal(after.entry_basis, 'WEIGHT'); assert.equal(Number(after.length_m), 17.5); assert.equal(Number(after.reference_length_m), 100);
    assert.equal(after.barcode, 'A1');
    assert.ok(Math.abs(Number(after.unit_cost) * 17.5 - 200) < 0.01, 'القيمة الإجمالية محفوظة');
    // idempotent
    const again = await applyUnitChange(db as never, { companyId: co, userId: null, rollIds: [a], targetUnit: 'KG', reason: 'اختبار', requestKey: 'k-apply-0001' });
    assert.equal(again.replayed, true);

    // تراجع
    await undoUnitChange(db as never, co, done.operationId, null);
    const back = (await q('SELECT * FROM fabric_rolls WHERE id=$1', [a]))[0];
    assert.equal(back.entry_basis, 'LENGTH'); assert.equal(Number(back.length_m), 100); assert.equal(Number(back.actual_weight_kg), 18); assert.equal(Number(back.unit_cost), 2);
    assert.equal(back.reference_length_m, null);
    await assert.rejects(undoUnitChange(db as never, co, done.operationId, null), /متراجَع/);

    // كغ ← متر ثم تراجع يرفض إن تغيّرت الكمية
    const d1 = await applyUnitChange(db as never, { companyId: co, userId: null, rollIds: [a], targetUnit: 'KG', reason: 'اختبار', requestKey: 'k-apply-0002' });
    const d2 = await applyUnitChange(db as never, { companyId: co, userId: null, rollIds: [a], targetUnit: 'METER', reason: 'عودة', requestKey: 'k-apply-0003' });
    const m = (await q('SELECT * FROM fabric_rolls WHERE id=$1', [a]))[0];
    assert.equal(m.entry_basis, 'LENGTH'); assert.equal(Number(m.length_m), 100);
    await q('UPDATE fabric_rolls SET length_m=90 WHERE id=$1', [a]);
    await assert.rejects(undoUnitChange(db as never, co, d2.operationId, null), /بأمان/);
    void d1;
  } finally { await db.query('ROLLBACK').catch(() => undefined); await db.end(); }
});
