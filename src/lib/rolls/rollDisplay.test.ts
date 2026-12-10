import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commercialDsan, groupRollRows, rollDisplayRowsFromReservation, ROLL_COLUMNS } from './rollDisplay';

const roll = (o: Record<string, unknown>) => ({ seq: 0, rollId: String(o.barcode), barcode: '0', rollNo: null, lot: null, entryBasis: 'LENGTH', lengthM: 10, weightKg: null, itemId: 'i', materialName: 'M', dsam: 'D1', colorId: 'c', colorName: 'ازرق', colorCode: 'V1', sold: false, removed: false, orderLineId: null, ...o }) as never;

test('commercialDsan never shows internal identifiers and never invents a code', () => {
  assert.equal(commercialDsan('IMP-MUSSOLINE-YARN-DYED-D5'), 'D5');
  assert.equal(commercialDsan('D5'), 'D5');
  assert.equal(commercialDsan('IMP-AUTO-123'), '');
  assert.equal(commercialDsan('264400-RAW'), '264400');
  assert.equal(commercialDsan(''), '');
});

test('rows are sequentially numbered 1..N and totals group by colour, material and grand', () => {
  const rows = rollDisplayRowsFromReservation([
    roll({ barcode: 'B3', materialName: 'B MAT', dsam: 'D2', colorName: 'احمر', colorCode: 'V2', lengthM: 5 }),
    roll({ barcode: 'B1', materialName: 'A MAT', dsam: 'IMP-A-MAT-D1', colorName: 'ازرق', colorCode: 'V1', lengthM: 10 }),
    roll({ barcode: 'B2', materialName: 'A MAT', dsam: 'D1', colorName: 'ازرق', colorCode: 'V1', entryBasis: 'WEIGHT', weightKg: 7.5, lengthM: 7.5 }),
    roll({ barcode: 'BX', removed: true }),
  ]);
  assert.deepEqual(rows.map((r) => r.seq), [1, 2, 3]);
  assert.deepEqual(rows.map((r) => r.dsan), ['D1', 'D1', 'D2']);
  const g = groupRollRows(rows);
  assert.equal(g.grand.rolls, 3); assert.equal(g.grand.meters, 15); assert.equal(g.grand.kg, 7.5);
  assert.equal(g.materials.length, 2); assert.equal(g.materials[0].colors[0].totals.rolls, 2);
  assert.deepEqual(ROLL_COLUMNS.map((c) => c.key), ['materialName', 'dsan', 'colorCode', 'colorName', 'meters', 'kg', 'seq', 'barcode', 'lot']);
});
