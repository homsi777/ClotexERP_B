import assert from 'node:assert/strict';
import {
  buildCartelaColorInventoryRowsHtml,
  chunkCartelaColorCells,
  inventoryQtyFontPt,
  type CartelaColorInventoryCell,
} from './renderCartelaColorBarcode';
import { DEFAULT_CARTELA_COLOR_PRINT_SETTINGS, stripPageHeightMm, stripPageWidthMm } from '../cartela/cartelaColorPrintSettings';

const cells: CartelaColorInventoryCell[] = [
  { code: 'V-22', quantity: 560.5, unit: 'm' },
  { code: 'V-20', quantity: 340, unit: 'm' },
  { code: 'V-18', quantity: 720.5, unit: 'm' },
  { code: 'V-15', quantity: 180, unit: 'm' },
];
const rows = chunkCartelaColorCells(cells);
const html = buildCartelaColorInventoryRowsHtml(rows, DEFAULT_CARTELA_COLOR_PRINT_SETTINGS);

// ثلاثة ستيكرات بالصف، والصف الأخير فيه خلية واحدة فقط وخليتان فارغتان
assert.equal(rows.length, 2);
assert.equal((html.match(/<main class="strip">/g) ?? []).length, 2, 'صفان');
assert.equal((html.match(/class="cell cell-inv"/g) ?? []).length, 4, 'أربعة ستيكرات ملوّنة');
assert.equal((html.match(/class="cell cell-empty"/g) ?? []).length, 2, 'خانتان فارغتان بالصف الأخير');
// المحتوى: الكود + الكمية + m فقط، بلا باركود
assert.ok(html.includes('V-22') && html.includes('560.50') && html.includes('720.50') && html.includes('340.00'));
assert.equal((html.match(/class="inv-unit"/g) ?? []).length, 4);
assert.ok(!html.includes('<svg') && !html.includes('class="bc-svg"') && !html.includes('class="name"'), 'لا باركود ولا اسم لون');
// نفس قالب الشريط وإعداداته: عرض الصفحة = 3×الخلية + فراغين
const w = stripPageWidthMm(DEFAULT_CARTELA_COLOR_PRINT_SETTINGS);
assert.ok(html.includes(`size: ${w}mm ${stripPageHeightMm(DEFAULT_CARTELA_COLOR_PRINT_SETTINGS)}mm`));
// وحدة الكيلو منفصلة
assert.ok(buildCartelaColorInventoryRowsHtml([[{ code: 'K1', quantity: 12.5, unit: 'kg' }]]).includes('>kg<'));
// الخط يكبر للأرقام القصيرة ويصغر للطويلة ضمن العرض
assert.ok(inventoryQtyFontPt('9.00', 22, 12) >= inventoryQtyFontPt('12345.00', 22, 12));
// صفوف فارغة لا تنهار
assert.ok(buildCartelaColorInventoryRowsHtml([]).includes('<main class="strip"></main>'));
console.log('renderCartelaColorInventory tests passed');
