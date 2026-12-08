import assert from 'node:assert/strict';
import {
  displayImportedItemCode,
  displayItemCode,
  displayInventoryMaterialCode,
  displayLabelMaterialCode,
  resolveDisplayMaterialCode,
} from './importDisplay';

const pastel = {
  internal_code: 'IMP-PASTEL-WAFFLE-CLO-1',
  supplier_code_item: 'CLO-1',
};
const astrli = {
  internal_code: 'IMP-ASTRLI-EKOSE-CLO-2',
  supplier_code_item: 'CLO-2',
};

assert.equal(displayInventoryMaterialCode(pastel), 'CLO-1');
assert.equal(displayInventoryMaterialCode(astrli), 'CLO-2');
assert.equal(displayLabelMaterialCode({
  internalCode: pastel.internal_code,
  supplierCode: pastel.supplier_code_item,
}), 'CLO-1');
assert.equal(resolveDisplayMaterialCode({
  internalCode: astrli.internal_code,
  supplierCode: astrli.supplier_code_item,
}), 'CLO-2');
assert.equal(displayImportedItemCode(pastel), 'CLO-1');
assert.equal(displayInventoryMaterialCode({
  internal_code: 'PLAIN-ce893c885af7',
  supplier_code_item: 'PLAIN',
}), 'PLAIN');
assert.equal(displayInventoryMaterialCode({
  internal_code: 'PLAIN-567bad9ea41e-RAW',
  supplier_code_item: 'PLAIN',
}), 'PLAIN');
assert.equal(displayInventoryMaterialCode({ internal_code: 'PLAIN-RAW2', supplier_code_item: 'PLAIN' }), 'PLAIN');
assert.equal(displayInventoryMaterialCode({
  internal_code: 'PLAIN-MOSCOW',
  supplier_code_item: 'PLAIN',
}), 'PLAIN-MOSCOW');

assert.equal(
  displayInventoryMaterialCode({ internal_code: 'L2_CLO-3', supplier_code_item: null }),
  'CLO-3',
);
assert.equal(
  displayInventoryMaterialCode({ internal_code: 'IMP-AUTO-WAFFL', supplier_code_item: null }),
  '',
);

console.log('importDisplay tests passed');

// كود الخامة للعرض: الموجود يُعرض كما هو، والمولَّد من النظام (IMP-/AUTO-/لاحقة معرّف) يختفي ويبقى الحقل فارغاً
{
  const assertEq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`); };
  assertEq(displayItemCode('IMP-اوكرانيا-ساده'), '', 'مولَّد بلا كود مورد → فارغ');
  assertEq(displayItemCode('IMP-AUTO-123', ''), '', 'AUTO → فارغ');
  assertEq(displayItemCode('IMP-اوكرانيا-ساده', 'UK-195'), 'UK-195', 'مولَّد مع كود مورد → كود المورد');
  assertEq(displayItemCode('2003-22 TOP'), '2003-22 TOP', 'كود حقيقي يُعرض كما هو');
  assertEq(displayItemCode('DYED-0123456789ab', 'DYED'), 'DYED', 'لاحقة معرّف مضافة لكود مشترك → الكود الأصلي فقط');
  assertEq(displayItemCode(null, null), '', 'لا كود → فارغ');
}

// كود داخلي بصيغة «اسم::كود» يُعرض كوداً فقط
{
  const { displayItemCode } = await import('./importDisplay');
  assert.equal(displayItemCode('SEE SAKER::TT', null), 'TT');
  assert.equal(displayItemCode('TT', null), 'TT');
  assert.equal(displayItemCode('IMP-X-1', 'S1'), 'S1');
}
