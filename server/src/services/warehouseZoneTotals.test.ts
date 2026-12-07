import test from 'node:test';
import assert from 'node:assert/strict';
import { totalsOf } from './warehouseZoneService.js';

test('totalsOf يفصل الأمتار عن الكيلوغرامات ولا يعدّ وزن مواصفات توب المتر', () => {
  const t = totalsOf([
    { length_m: 100, weight_kg: 18, entry_basis: 'LENGTH' },
    { length_m: 50, weight_kg: 9, entry_basis: null },
    { length_m: 25, weight_kg: 25, entry_basis: 'WEIGHT' },
  ]);
  assert.deepEqual(t, { count: 3, meters: 150, weightKg: 25 });
});
