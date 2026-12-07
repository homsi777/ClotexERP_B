import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('نوع القماش جزء من الهوية: الخام لا يُدمج مع الجاهز، تبويبات الشجرة، ومعاينة مستودع خام دون تغيير', { skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1' }, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'fs_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { mergeDefinitions, previewMerge, applyRelink, editDefinition } = await import('./fabricTaxonomyService.js');
    const { loadTaxonomyTree } = await import('./fabricTaxonomyAuditService.js');
    const { previewRawWarehouseReclass } = await import('./fabricStageReclassService.js');
    const { ensureItem } = await import('./stockImportJobService.js');
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'FS','m')", [co]);
    const whRaw = (await q("INSERT INTO warehouses(company_id,code,name,fabric_stage) VALUES ($1,'R','خام','RAW') RETURNING id", [co]))[0].id;
    const whFin = (await q("INSERT INTO warehouses(company_id,code,name,fabric_stage) VALUES ($1,'F','جاهز','FINISHED') RETURNING id", [co]))[0].id;
    const row = (name: string, code: string, stage?: 'RAW' | 'FINISHED') => ({ materialName: name, materialCode: code, matchByCode: code, resolvedInternalCode: code, unit: 'meter', fabricStage: stage }) as never;

    // نفس الاسم والكود بنوعين ← خامتان منفصلتان
    const raw = await ensureItem(db as never, co, null, row('COMO', '1001', 'RAW'), 1);
    const fin = await ensureItem(db as never, co, null, row('COMO', '1001', 'FINISHED'), 2);
    assert.notEqual(raw.id, fin.id, 'الخام والجاهز لا يُدمجان رغم تطابق الاسم والكود');
    assert.equal((await ensureItem(db as never, co, null, row('como', '1001', 'RAW'), 3)).id, raw.id);
    assert.equal((await ensureItem(db as never, co, null, row('como', '1001', 'FINISHED'), 4)).id, fin.id);
    // PLAIN كود تجاري عادي لا نمط
    const plain = await ensureItem(db as never, co, null, row('SATIN', 'PLAIN', 'RAW'), 5);
    assert.equal((await q('SELECT supplier_code, pattern_id FROM fabric_items WHERE id=$1', [plain.id]))[0].supplier_code, 'PLAIN');
    assert.equal((await q('SELECT pattern_id FROM fabric_items WHERE id=$1', [plain.id]))[0].pattern_id, null);

    const color = (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,'أسود','V1') RETURNING id", [co]))[0].id;
    const roll = async (bc: string, it: string, wh: string, len: number, basis = 'LENGTH') => (await q(
      `INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m,unit_cost,currency_code,status,entry_basis) VALUES ($1,$2,$3,$4,$5,$6,2,'USD','AVAILABLE',$7) RETURNING id`,
      [co, bc, it, color, wh, len, basis]))[0].id as string;
    const r1 = await roll('R-1', raw.id, whRaw, 100), r2 = await roll('R-2', plain.id, whRaw, 30, 'WEIGHT'), f1 = await roll('F-1', fin.id, whFin, 50);

    // الدمج والنقل بين النوعين مرفوضان
    const pm = await previewMerge(db as never, { companyId: co, entity: 'item', sourceId: raw.id, targetId: fin.id });
    assert.match(String(pm.conflict), /مرحلتين مختلفتين/);
    await assert.rejects(mergeDefinitions(db as never, { companyId: co, userId: null, entity: 'item', sourceId: raw.id, targetId: fin.id, reason: 'x', requestKey: 'fs-merge-0001' }), /مرحلتين/);
    await assert.rejects(applyRelink(db as never, { companyId: co, userId: null, opType: 'MOVE_ROLLS', rollIds: [r1], targetItemId: fin.id, reason: 'x', requestKey: 'fs-relink-001' } as never), /مرحلتين/);

    // التبويبات
    const names = async (s: 'RAW' | 'FINISHED' | null) => [...new Set((await loadTaxonomyTree(co, db as never, s)).map((x: { item_id: string }) => x.item_id))].sort();
    assert.deepEqual(await names('RAW'), [raw.id, plain.id].sort());
    assert.deepEqual(await names('FINISHED'), [fin.id]);
    assert.equal((await names(null)).length, 3);

    // معاينة مستودع الخام: لا تغيّر شيئاً
    const snap = async () => q(`SELECT barcode,length_m::text,unit_cost::text,warehouse_id,status,item_id FROM fabric_rolls ORDER BY barcode`);
    const before = JSON.stringify(await snap());
    const stagesBefore = JSON.stringify(await q('SELECT id,fabric_stage FROM fabric_items ORDER BY id'));
    const pv = await previewRawWarehouseReclass(db as never, co, whRaw);
    assert.equal(pv.applyEnabled, false);
    assert.deepEqual({ rolls: pv.totals.rolls, meters: pv.totals.meters, kg: pv.totals.kg }, { rolls: 2, meters: 100, kg: 30 });
    assert.equal(JSON.stringify(await snap()), before); assert.equal(JSON.stringify(await q('SELECT id,fabric_stage FROM fabric_items ORDER BY id')), stagesBefore);
    await assert.rejects(previewRawWarehouseReclass(db as never, co, whFin), /خام/);

    // تعديل النوع صراحةً مسموح، وقيمة خاطئة مرفوضة
    await assert.rejects(editDefinition(db as never, { companyId: co, userId: null, entity: 'item', id: plain.id, patch: { fabric_stage: 'X' }, reason: 'اختبار', requestKey: 'fs-edit-00001' }), /خام أو جاهز/);
    void f1; void r2;
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
