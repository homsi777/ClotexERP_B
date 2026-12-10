import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numberRollRows, type RollDisplayRow } from '../rolls/rollDisplay';
import { renderRollTableBlockHtml, rollTotalsSummaryText } from './rollTableBlock';
import { groupRollRows } from '../rolls/rollDisplay';

const row = (o: Partial<RollDisplayRow>): Omit<RollDisplayRow, 'seq'> => ({ rollId: String(o.barcode), materialName: 'M', dsan: 'D1', colorCode: 'V1', colorName: 'ازرق', meters: 10, kg: 2, barcode: '0', lot: '', rollNo: '', sold: false, basis: 'LENGTH', ...o });

test('shared block: mandated column order, sequential numbers, named totals never mixed', () => {
  const rows = numberRollRows([row({ barcode: 'B2' }), row({ barcode: 'B1', meters: 5, kg: 1 }), row({ barcode: 'B3', basis: 'WEIGHT', meters: 0, kg: 7.5, colorName: 'احمر', colorCode: 'V2' })]);
  assert.deepEqual(rows.map((r) => r.seq), [1, 2, 3]);
  const g = groupRollRows(rows).grand;
  assert.equal(g.meters, 15); assert.equal(g.kg, 10.5); assert.equal(g.kgUnit, 7.5, 'الكمية بالكيلو جزء من الوزن الفعلي لا تُجمع معه ثانية');
  const html = renderRollTableBlockHtml(rows, { lang: 'ar' });
  const heads = [...html.matchAll(/<th>([^<]*)<\/th>/g)].map((m) => m[1]);
  assert.deepEqual(heads, ['اسم الخامة', 'كود الدسان', 'كود اللون', 'اسم اللون', 'المتر', 'الكيلو', 'رقم التوب', 'الباركود', 'رقم اللوط']);
  assert.match(rollTotalsSummaryText(g), /إجمالي الأمتار: 15\.00 — إجمالي الوزن الفعلي: 10\.50 — منها كمية معتمدة بالكيلو: 7\.50/);
  assert.match(renderRollTableBlockHtml(rows, { lang: 'tr' }), /Kumaş adı/);
});
