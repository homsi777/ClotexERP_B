import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import {
  applyConflictDecisions,
  conflictKey,
  detectClassificationConflicts,
  detectImportLayout,
  parseStockWorkbook,
  pickDefaultSheet,
  stockRowColorLabel,
} from './stockExcelImport.ts';

const minimalHeaders = ['', 'اسم الصنف', 'رمز الصنف', 'اللون', 'الكمية'];
assert.equal(detectImportLayout('incoming', minimalHeaders), 'aleppo_incoming_minimal');
assert.equal(detectImportLayout('balance', ['رمز اللون', 'اسم الصنف', 'المخزن']), 'aleppo_balance');

const xlsxPath = 'مستودعات حلب للتنزيل.xlsx';
if (fs.existsSync(xlsxPath)) {
  const buf = fs.readFileSync(xlsxPath);
  const file = {
    name: xlsxPath,
    size: buf.length,
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  };
  const preview = await parseStockWorkbook(file as unknown as File);
  const incoming = pickDefaultSheet(preview);
  assert.equal(incoming.sheetName, 'وارد');
  assert.equal(incoming.kind, 'incoming');
  assert.equal(incoming.importLayout, 'aleppo_incoming_minimal');
  assert.equal(incoming.totalRows, 1317);
  assert.ok(incoming.totalQuantity > 80_000);

  const alexandra = incoming.rows.find((r) => r.itemName === 'Alexandra' && r.colorName === 'فضي');
  assert.ok(alexandra);
  assert.equal(alexandra.itemCode, 'Jakar');
  assert.equal(alexandra.quantity, 54);

  const balance = preview.sheets.find((s) => s.kind === 'balance');
  assert.ok(balance);
  assert.equal(balance.importLayout, 'aleppo_balance');
  const elizaRows = balance.rows.filter((r) => r.itemName === 'Eliza');
  assert.ok(elizaRows.length > 0);
  assert.ok(elizaRows.some((r) => r.quantity === 132));

  const noColorRows = incoming.rows.filter((r) => r.itemName && !stockRowColorLabel(r));
  assert.equal(noColorRows.length, 19);
}

const halab15 = 'مستودعات حلب-15.xlsx';
if (fs.existsSync(halab15)) {
  const buf = fs.readFileSync(halab15);
  const file = {
    name: halab15,
    size: buf.length,
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  };
  const preview = await parseStockWorkbook(file as unknown as File);
  const incoming = pickDefaultSheet(preview);
  assert.equal(incoming.sheetName, 'وارد');
  assert.equal(incoming.importLayout, 'aleppo_incoming_minimal');
  assert.equal(incoming.distinctItemCount, 13);
  assert.equal(incoming.totalRows, 211);

  const itemNames = new Set(incoming.rows.map((r) => r.itemName).filter(Boolean));
  assert.equal(itemNames.size, 13);
}

// تعارضات شجرة التصنيف: الهوية = اسم خامة + كود خامة؛ نفس كود الخامة لخامتين مختلفتين ليس تعارضاً
{
  const r = (itemName: string, itemCode: string, colorName: string, colorCode: string) => ({ itemName, itemCode, colorName, colorNameTr: '', colorCode });
  const ok = detectClassificationConflicts([
    r('COMO', '1001', 'بيج', 'V2'), r('COMO', '1001', 'بيج', 'V2'),
    r('POPLIN 50*50', '1001', 'بيج', 'V3'), // نفس اسم اللون بكود مختلف تحت خامة أخرى: مسموح
  ]);
  assert.equal(ok.length, 0);
  const conflicts = detectClassificationConflicts([
    r('MOSOLIN LINEN', '2601', 'بيج', 'V1'), r('MOSOLIN LINEN', '2601', 'بيج', 'V4'),
    r('MOSOLIN LINEN', '2601', 'أصفر', 'V4'),
  ]);
  assert.deepEqual(conflicts.map((c) => c.kind).sort(), ['CODE_MULTI_COLOR', 'COLOR_MULTI_CODE']);
}

// قرارات التعارض الصريحة: لا حلّ تلقائي؛ والقرار يطال الصفوف المتعارضة فقط
{
  const r = (itemName: string, itemCode: string, colorName: string, colorCode: string) => ({ itemName, itemCode, colorName, colorNameTr: '', colorCode });
  const rows = [
    r('MOSOLIN LINEN', '2601', 'بيج', 'V1'), r('MOSOLIN LINEN', '2601', 'بيج', 'V4'), r('MOSOLIN LINEN', '2601', 'أصفر', 'V4'),
    r('COMO', '1001', 'بيج', 'V2'),
  ];
  const conflicts = detectClassificationConflicts(rows);
  const byName = conflicts.find((c) => c.kind === 'COLOR_MULTI_CODE')!;
  const byCode = conflicts.find((c) => c.kind === 'CODE_MULTI_COLOR')!;
  // بلا قرارات: لا تغيير
  assert.equal(applyConflictDecisions(rows, conflicts, {}).rows.length, 4);
  // توحيد «بيج» على V1: صفّا «بيج» فقط يتغيّران، والخامة الأخرى لا تُمسّ
  const set = applyConflictDecisions(rows, conflicts, { [conflictKey(byName)]: { mode: 'set', value: 'V1' } });
  assert.deepEqual(set.rows.map((x) => x.colorCode), ['V1', 'V1', 'V4', 'V2']);
  assert.equal(set.modified, 2);
  // استبعاد صفوف الكود V4 المشترك بين لونين
  const ex = applyConflictDecisions(rows, conflicts, { [conflictKey(byCode)]: { mode: 'exclude' } });
  assert.equal(ex.excluded, 2);
  assert.equal(ex.rows.length, 2);
  // الإبقاء كما هو
  const keep = applyConflictDecisions(rows, conflicts, { [conflictKey(byName)]: { mode: 'keep' }, [conflictKey(byCode)]: { mode: 'keep' } });
  assert.equal(keep.rows.length, 4);
  assert.equal(keep.modified + keep.excluded, 0);
}

console.log('stockExcelImport.test.ts: OK');
