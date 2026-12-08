import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('توحيد نوع القماش عند الإدخال: تلقائي من المستودع، اختلاف يتطلب تأكيداً، والبحث/الإنشاء داخل شجرة النوع', { skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1' }, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'se_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { resolveEntryStage } = await import('../utils/fabricStageResolve.js');
    const { resolveFabricClassificationWithClient } = await import('./fabricClassificationService.js');
    const { findOrCreateImportFabricItem, findFabricItemForPurchaseImport } = await import('../utils/purchaseImportMaterialCodes.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'SE','m')", [co]);
    const whRaw = (await q("INSERT INTO warehouses(company_id,code,name,fabric_stage) VALUES ($1,'R','خام','RAW') RETURNING id", [co]))[0].id;
    const whFin = (await q("INSERT INTO warehouses(company_id,code,name,fabric_stage) VALUES ($1,'F','جاهز','FINISHED') RETURNING id", [co]))[0].id;
    const whNone = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'N','عام') RETURNING id", [co]))[0].id;

    // تلقائي من المستودع
    assert.equal((await resolveEntryStage(db as never, co, { warehouseId: whRaw })).stage, 'RAW');
    assert.equal((await resolveEntryStage(db as never, co, { warehouseId: whFin })).stage, 'FINISHED');
    assert.equal((await resolveEntryStage(db as never, co, { warehouseId: whNone })).stage, null);
    // يدوي على مستودع غير مصنّف
    assert.equal((await resolveEntryStage(db as never, co, { warehouseId: whNone, requested: 'RAW' })).stage, 'RAW');
    // اختلاف: يُرفض دون تأكيد، ويُقبل بالتأكيد
    await assert.rejects(resolveEntryStage(db as never, co, { warehouseId: whRaw, requested: 'FINISHED' }), (e: { code?: string }) => e.code === 'STAGE_MISMATCH');
    const ok = await resolveEntryStage(db as never, co, { warehouseId: whRaw, requested: 'FINISHED', confirmMismatch: true });
    assert.equal(ok.stage, 'FINISHED'); assert.equal(ok.mismatch, true);

    // استيراد المشتريات: نفس الاسم والكود بنوعين ← خامتان، والبحث داخل النوع فقط
    const a = await findOrCreateImportFabricItem(db as never, co, 'COMO', '2002', 'RAW');
    const b = await findOrCreateImportFabricItem(db as never, co, 'COMO', '2002', 'FINISHED');
    assert.notEqual(a.id, b.id);
    assert.equal((await findOrCreateImportFabricItem(db as never, co, 'como', '2002', 'RAW')).id, a.id);
    assert.equal(await findFabricItemForPurchaseImport(db as never, co, 'COMO', '2002', 'FINISHED'), b.id);
    assert.equal((await q('SELECT fabric_stage FROM fabric_items WHERE id=$1', [a.id]))[0].fabric_stage, 'RAW');
    assert.equal((await q('SELECT supplier_code FROM fabric_items WHERE id=$1', [b.id]))[0].supplier_code, '2002');

    // تصنيف الأقمشة: الحل داخل شجرة النوع
    const cat = async (parent: string | null, code: string, name: string) => (await q(
      `INSERT INTO fabric_categories(company_id,parent_id,code,name) VALUES ($1,$2,$3,$4) RETURNING id`, [co, parent, code, name]))[0].id as string;
    const c1 = await cat(null, 'SAT', 'SATIN');
    const c2 = await cat(c1, '3003', '3003');
    const r = await resolveFabricClassificationWithClient(db as never, { companyId: co, level1CategoryId: c1, level2CategoryId: c2, stage: 'RAW' });
    const f = await resolveFabricClassificationWithClient(db as never, { companyId: co, level1CategoryId: c1, level2CategoryId: c2, stage: 'FINISHED' });
    assert.notEqual(r.itemId, f.itemId);
    assert.equal((await resolveFabricClassificationWithClient(db as never, { companyId: co, level1CategoryId: c1, level2CategoryId: c2, stage: 'RAW' })).itemId, r.itemId);
    assert.equal((await q('SELECT fabric_stage FROM fabric_items WHERE id=$1', [f.itemId]))[0].fabric_stage, 'FINISHED');
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
