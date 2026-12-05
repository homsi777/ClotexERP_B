import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareRow } from './stockImportJobService.js';

// قيد fabric_rolls: gsm و width_cm بخانتين عشريتين وأكبر من صفر؛ 0.004 كانت تُقرَّب في القاعدة إلى 0.00 فتُفشل الدفعة كلها.
test('stock import: tiny gsm/width values never reach the DB as 0.00', () => {
  const base = { itemName: 'اوكارنيا', quantity: 50, colorName: 'ساده' };
  const tiny = prepareRow({ ...base, gsm: 0.004, widthCm: 0.003 } as never, 1);
  assert.equal(tiny.gsm, null); assert.equal(tiny.widthCm, null);
  const ok = prepareRow({ ...base, gsm: 150.126, widthCm: 149.999 } as never, 2);
  assert.equal(ok.gsm, 150.13); assert.equal(ok.widthCm, 150);
  const none = prepareRow({ ...base, gsm: 0 } as never, 3);
  assert.equal(none.gsm, null);
});

// كجم/kg: الكمية هي الوزن؛ التوب يُتابَع بالكيلو فقط (entry_basis=WEIGHT) كإدخال خامة جديدة، وبلا وزن محسوب. المتر يبقى LENGTH.
test('stock import: kg rows become WEIGHT rolls, meter rows stay LENGTH', () => {
  const kg = prepareRow({ itemName: 'فرو', quantity: 22.85, unit: 'kg', colorName: 'بيج' } as never, 1);
  assert.equal(kg.entryBasis, 'WEIGHT'); assert.equal(kg.actualWeightKg, 22.85); assert.equal(kg.lengthM, 22.85); assert.equal(kg.calculatedWeightKg, null);
  const kgWithDims = prepareRow({ itemName: 'فرو', quantity: 20, unit: 'kg', widthCm: 150, gsm: 200, colorName: 'بيج' } as never, 2);
  assert.equal(kgWithDims.entryBasis, 'WEIGHT'); assert.equal(kgWithDims.calculatedWeightKg, null, 'لا وزن محسوب لتوب الوزن');
  const m = prepareRow({ itemName: 'اوكارنيا', quantity: 50, unit: 'متر', widthCm: 150, gsm: 150, colorName: 'ساده' } as never, 3);
  assert.equal(m.entryBasis, 'LENGTH'); assert.equal(m.actualWeightKg, null); assert.ok((m.calculatedWeightKg ?? 0) > 0);
});
