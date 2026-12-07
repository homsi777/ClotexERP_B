import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('import audit: finds POPLIN rolls merged under COMO/1001, read-only, file comparison', {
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
    const schema = 'aud_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    const { runImportAudit, listAuditableBatches } = await import('./fabricImportAuditService.js');
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    await db.query("SELECT set_config('app.taxonomy_bulk','on',true)"); // يحاكي بيانات قديمة متعارضة
    const company = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'AU','audit')", [company]);
    const wh = (await q("INSERT INTO warehouses(company_id,code,name) VALUES ($1,'W1','المستودع الرئيسي') RETURNING id", [company]))[0].id;
    // الحالة بعد الخلل القديم: خامة واحدة COMO/1001، ولون بيج/V2 واحد
    const como = (await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'1001','1001','COMO') RETURNING id", [company]))[0].id;
    const beige = (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,'بيج','V2') RETURNING id", [company]))[0].id;
    const batch = (await q(
      `INSERT INTO purchase_import_batches(company_id,file_name,status,source_type,extracted_metadata)
       VALUES ($1,'CLOTEX_import_meter_corrected.xlsx','CONFIRMED','STOCK_IMPORT','{"importLayout":"flat_item_color_qty"}') RETURNING id`, [company]))[0].id;
    const mk = async (rowNo: number, raw: Record<string, unknown>, opts: { lenNow?: number; status?: string; noRoll?: boolean } = {}) => {
      let rollId: string | null = null;
      if (!opts.noRoll) {
        rollId = (await q(
          `INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m,status,import_batch_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [company, `BC${rowNo}`, como, beige, wh, opts.lenNow ?? raw.quantity, opts.status ?? 'AVAILABLE', batch]))[0].id;
        await q(`INSERT INTO inventory_movements(company_id,roll_id,movement_type,to_warehouse_id,new_status,length_delta_m) VALUES ($1,$2,'OPENING',$3,'AVAILABLE',$4)`, [company, rollId, wh, raw.quantity]);
        if (opts.status === 'SOLD') await q(`INSERT INTO inventory_movements(company_id,roll_id,movement_type,old_status,new_status,length_delta_m) VALUES ($1,$2,'SALE','AVAILABLE','SOLD',$3)`, [company, rollId, -Number(raw.quantity)]);
      }
      await q(`INSERT INTO purchase_import_rows(company_id,batch_id,row_no,raw_data,normalized_data,status,created_roll_id) VALUES ($1,$2,$3,$4,$4,$5,$6)`,
        [company, batch, rowNo, JSON.stringify(raw), opts.noRoll ? 'ERROR' : 'IMPORTED', rollId]);
    };
    const r = (itemName: string, itemCode: string, colorName: string, colorCode: string, quantity: number) => ({ itemName, itemCode, colorName, colorCode, quantity, unit: 'متر', lotNo: '' });
    await mk(1, r('COMO', '1001', 'بيج', 'V2', 64));                       // صحيح
    await mk(2, r('COMO', '1001', 'بيج', 'V2', 77), { lenNow: 20, status: 'SOLD' }); // صحيح، بيع جزء/كله لاحقاً (ليس خطأ)
    await mk(3, r('POPLIN 50*50', '1001', 'بيج', 'V2', 90));               // خامة خاطئة
    await mk(4, r('POPLIN 50*50', '1001', 'بيج', 'V3', 55));               // خامة + كود لون خاطئان
    await mk(5, r('COMO', '1001', 'أسود', 'V5', 40));                       // لون خاطئ (اسم+كود)
    await mk(6, r('COMO', '1001', 'بيج', 'V2', 10), { noRoll: true });      // لم يُستورد

    // توب مرتبط بالدفعة بلا صف مصدر (يتعذّر تحديد مصدره) + لون بيج/V3 مستخدم ضمن COMO ← تعارض قائم بالمخزون
    const beige3 = (await q("INSERT INTO fabric_colors(company_id,name_ar,color_code) VALUES ($1,'بيج','V3') RETURNING id", [company]))[0].id;
    await q(`INSERT INTO fabric_rolls(company_id,barcode,item_id,color_id,warehouse_id,length_m,status,import_batch_id) VALUES ($1,'BC-ORPHAN',$2,$3,$4,33,'AVAILABLE',$5)`, [company, como, beige3, wh, batch]);
    // نسخة مكرّرة من خامة (اسم+كود) بمعرّف داخلي مختلف
    await q("INSERT INTO fabric_items(company_id,internal_code,supplier_code,name) VALUES ($1,'IMP-COMO-1001','1001','como')", [company]);

    const counts = async () => (await q(`SELECT (SELECT count(*) FROM fabric_rolls) r,(SELECT count(*) FROM fabric_items) i,(SELECT count(*) FROM fabric_colors) c,(SELECT count(*) FROM inventory_movements) m,(SELECT count(*) FROM purchase_import_rows) pr`))[0];
    const before = await counts();
    const rpt = await runImportAudit(company, { batchIds: [batch] }, db);
    assert.deepEqual(await counts(), before, 'التدقيق قراءة فقط');
    assert.equal(rpt.readOnly, true);
    const s = rpt.summary;
    assert.equal(s.totalRows, 7); // 6 صفوف + توب بلا صف مصدر
    assert.equal(s.auditedRolls, 6);
    assert.equal(s.affectedRolls, 3);
    assert.deepEqual(s.exclusive, { itemNameOnly: 1, itemCodeOnly: 0, colorNameOnly: 0, colorCodeOnly: 0, multiIssue: 2 });
    assert.equal(s.duplicateRollLinks, 0);
    assert.equal(s.matched, 2);
    assert.equal(s.wrongItemName, 2);
    assert.equal(s.wrongColorCode, 2); // صف 4 (V3) وصف 5 (V5)
    assert.equal(s.wrongColorName, 1);
    assert.equal(s.multiIssue, 2); // صف 4 (خامة+كود لون) وصف 5 (اسم+كود لون)
    assert.equal(s.undetermined, 2);
    assert.equal(s.qtyChangedSinceImport, 1);
    assert.equal(s.withLaterMovements, 1);
    // اختلاف الكمية بعد البيع لا يجعله خطأ تصنيف
    const sold = rpt.rows.find((x) => x.rowNo === 2)!;
    assert.equal(sold.category, 'MATCH');
    assert.equal(sold.qtyChanged, true);
    // الصف الخاطئ يحمل الباركود والبيانات الحالية والصحيحة والسبب
    const bad = rpt.rows.find((x) => x.rowNo === 3)!;
    assert.equal(bad.barcode, 'BC3');
    assert.equal(bad.current.itemName, 'COMO');
    assert.equal(bad.expected.itemName, 'POPLIN 50*50');
    assert.equal(bad.confidence, 'HIGH');
    assert.match(bad.reason, /اسم الخامة/);
    // مجموعة الدمج الخاطئ: COMO فيها 2 أتواب أجنبية (POPLIN) وتبقى 2 صحيحة (صف 1 و2)... والصف 5 لونه خاطئ فقط
    assert.equal(rpt.mergedItems.length, 1);
    const g = rpt.mergedItems[0];
    assert.equal(g.itemName, 'COMO');
    assert.equal(g.foreignRolls, 2);
    assert.equal(g.correctRolls, 3);
    assert.equal(g.foreign[0].expectedItemName, 'POPLIN 50*50');
    assert.equal(g.foreign[0].rolls, 2);
    assert.equal(g.foreign[0].targetItemId, null, 'لا توجد خامة POPLIN صحيحة بعد');
    // مجموعة اللون: بيج/V2 احتوى توبين من بيج/V3 وأسود/V5
    assert.equal(rpt.mergedColors.length, 1);
    assert.equal(rpt.mergedColors[0].foreignRolls, 2);
    assert.equal((await listAuditableBatches(company, db)).length, 1);
    // التغطية: الدفعة جزئية (صف بلا توب + توب بلا صف) وتحتاج رفع الملف
    const cov = rpt.coverage.find((c) => c.batchId === batch)!;
    assert.equal(cov.shape, 'STOCK');
    assert.equal(cov.level, 'PARTIAL');
    assert.equal(cov.rollsWithoutSourceRow, 1);
    assert.equal(cov.needsUpload, true);
    // التعارضات القائمة والتكرارات
    assert.ok(rpt.conflictingClassifications.some((c) => c.kind === 'COLOR_MULTI_CODE' && c.subject === 'بيج' && c.values.length === 2));
    assert.equal(rpt.duplicateItems.length, 1);
    assert.equal(rpt.duplicateItems[0].itemIds.length, 2);

    // مقارنة بملف مرفوع: الصف 1 مطابق، الصف 2 يختلف عن المخزَّن (الملف هو المرجع)
    const file = {
      fileName: 'clotex_import_meter_corrected.XLSX',
      rows: [
        { seq: 1, ...r('COMO', '1001', 'بيج', 'V2', 64) },
        { seq: 2, ...r('COMO', '1001', 'بيج', 'V9', 77) },
        { seq: 99, ...r('X', '1', 'y', 'z', 1) },
      ],
    };
    const rpt2 = await runImportAudit(company, { files: [file] }, db);
    assert.equal(rpt2.batches[0].matchedUploadedFile, 'clotex_import_meter_corrected.XLSX');
    const row2 = rpt2.rows.find((x) => x.rowNo === 2)!;
    assert.equal(row2.source, 'FILE');
    assert.equal(row2.category, 'WRONG_COLOR_CODE');
    assert.equal(row2.confidence, 'MEDIUM');
    assert.equal(rpt2.summary.uploadedFileMismatch, 1);
    assert.ok(rpt2.notes.some((n) => n.includes('غير موجود بسجل الاستيراد')));
    assert.deepEqual(await counts(), before);
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
