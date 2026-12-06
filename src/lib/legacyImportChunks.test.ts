import assert from 'node:assert/strict';
import { chunkLegacyRows, slimRow } from './legacyImportChunks';
import type { LegacyStatementParsedRow } from './customerLegacyStatementExcelParser';

const mk = (rowIndex: number, headerRowIndex: number, extra: Record<string, unknown> = {}) => ({
  rowIndex, headerRowIndex, documentType: null, documentNo: null, documentDate: null, documentRef: null, description: 'x'.repeat(40),
  unitPrice: null, quantity: null, bonus: null, pieceCount: null, lineTotal: null, unit: null, warehouseName: null, rollLotNo: null, itemCode: null,
  netAmount: null, priceWithTax: null, debit: 0, credit: 0, netDebit: 0, netCredit: 0, currencyCode: null, raw: new Array(30).fill('x'.repeat(20)), ...extra,
}) as unknown as LegacyStatementParsedRow;

// 3000 مستنداً: رأس + 2 تفاصيل لكل منها
const rows: LegacyStatementParsedRow[] = [];
for (let d = 0; d < 3000; d++) {
  const h = d * 3 + 1;
  rows.push(mk(h, h, { documentType: 'فاتورة بيع', documentNo: String(d), debit: 100 }));
  rows.push(mk(h + 1, h, { quantity: 1, lineTotal: 50 }));
  rows.push(mk(h + 2, h, { quantity: 2, lineTotal: 50 }));
}
const slim = slimRow(rows[0]) as unknown as Record<string, unknown>;
assert.ok(!('raw' in slim) && !('unitPrice' in slim) && slim.debit === 100 && slim.credit === 0 && slim.documentType === 'فاتورة بيع', 'يُزال الخام والحقول الفارغة ويبقى الصفر');

const chunks = chunkLegacyRows(rows, 100_000);
assert.ok(chunks.length > 3, 'يُقسَّم إلى عدة أجزاء');
assert.equal(chunks.reduce((s, c) => s + c.length, 0), rows.length, 'لا يضيع أي صف');
for (const c of chunks) {
  assert.ok(JSON.stringify(c).length < 130_000, 'كل جزء أصغر من الحد (بتسامح مجموعة مستند واحدة)');
  assert.equal(c[0].rowIndex, c[0].headerRowIndex, 'كل جزء يبدأ برأس مستند (لا تُفصل التفاصيل عن رأسها)');
}
// ترتيب الصفوف محفوظ
assert.deepEqual(chunks.flat().map((r) => r.rowIndex), rows.map((r) => r.rowIndex));
// ملف صغير = جزء واحد
assert.equal(chunkLegacyRows(rows.slice(0, 30), 100_000).length, 1);
// الملف الكامل بالحجم الافتراضي: كل جزء أقل من 1MB (حد nginx الافتراضي)
for (const c of chunkLegacyRows(rows)) assert.ok(JSON.stringify({ rows: c }).length < 900_000);

console.log('legacyImportChunks tests passed');
