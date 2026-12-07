import assert from 'node:assert/strict';
import { classifyAuditRow, normCode, normText, qtyChanged, sameSourceRow } from './fabricImportAuditCore.ts';

const src = (o: Partial<Parameters<typeof classifyAuditRow>[0]> = {}) => ({
  itemName: 'COMO', itemCode: '1001', colorName: 'بيج', colorCode: 'V2', lotNo: '', quantity: 50, unit: 'متر', ...o,
});
const act = (o: Partial<Parameters<typeof classifyAuditRow>[1]> = {}) => ({
  itemName: 'COMO', internalCode: '1001', supplierCode: '1001', colorNameAr: 'بيج', colorNameTr: '', colorCode: 'V2', supplierColorCode: '', lotNo: '', ...o,
});

assert.equal(classifyAuditRow(src(), act()).category, 'MATCH');
// POPLIN دخل تحت COMO بسبب كود 1001
const merged = classifyAuditRow(src({ itemName: 'POPLIN 50*50' }), act());
assert.equal(merged.category, 'WRONG_ITEM_NAME');
assert.deepEqual(merged.issues, ['ITEM_NAME']);
// كود الخامة: يُقارَن بالكود التجاري أو الداخلي، وبصيغة name::code القديمة
assert.equal(classifyAuditRow(src(), act({ supplierCode: '', internalCode: 'COMO::1001' })).category, 'MATCH');
assert.equal(classifyAuditRow(src({ itemCode: '1002' }), act()).category, 'WRONG_ITEM_CODE');
// لون بكود خاطئ (بيج V3 دخل على بيج V2)
assert.equal(classifyAuditRow(src({ colorCode: 'V3' }), act()).category, 'WRONG_COLOR_CODE');
assert.equal(classifyAuditRow(src({ colorName: 'أسود' }), act()).category, 'WRONG_COLOR_NAME');
// أكثر من مشكلة
const multi = classifyAuditRow(src({ itemName: 'POPLIN 50*50', colorCode: 'V3' }), act());
assert.equal(multi.category, 'MULTI');
assert.deepEqual(multi.issues, ['ITEM_NAME', 'COLOR_CODE']);
// ملف بلا كود لون/خامة لا يُعتبر خطأ
assert.equal(classifyAuditRow(src({ itemCode: '', colorCode: '' }), act({ supplierCode: '', internalCode: 'AUTO-1', colorCode: '' })).category, 'MATCH');
// لوط
assert.equal(classifyAuditRow(src({ lotNo: '3' }), act({ lotNo: '' })).lotMismatch, true);
assert.equal(classifyAuditRow(src({ lotNo: '' }), act({ lotNo: '2' })).lotMismatch, false);
// تطبيع
assert.equal(normText('  أوف   وايت '), normText('اوف وايت'));
assert.equal(normCode(' V1 '), normCode('v1'));
// الكمية: فرق معلومة
assert.equal(qtyChanged(50, 50), false);
assert.equal(qtyChanged(50, 12.5), true);
assert.equal(sameSourceRow(src(), src({ quantity: 50 })), true);
assert.equal(sameSourceRow(src(), src({ quantity: 51 })), false);
console.log('fabricImportAuditCore.test.ts: OK');

// اختلاف تنسيق الكود فقط (CLO1 مقابل CLO-1) ← فئة مستقلة وليست مطابقة
{
  const fm = classifyAuditRow(src({ itemCode: 'CLO1' }), act({ supplierCode: 'CLO-1', internalCode: 'CLO-1' }));
  assert.equal(fm.category, 'FORMAT_ONLY');
  assert.deepEqual(fm.issues, ['ITEM_CODE']);
}
