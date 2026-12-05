import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseLegacyStatementWorkbook } from './customerLegacyStatementExcelParser.ts';

const HEADERS = ['صافي مدين', 'صافي دائن', 'مدين', 'دائن', 'تاريخ السند', 'رقم السند', 'نوع السند', 'رقم الوثيقة', 'البيان', 'السعر', 'الكمية', 'بونص', 'العدد', 'الإجمالي'];
const row = (o: Record<string, unknown>) => HEADERS.map((h) => o[h] ?? '');

async function parse(rows: unknown[][]) {
  const ws = XLSX.utils.aoa_to_sheet([HEADERS, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'كشف');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const file = { name: 't.xlsx', size: buf.length, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
  return parseLegacyStatementWorkbook(file as unknown as File);
}
const footer = (cd: number, cc: number, td: number, tc: number) => [
  ['الرصيد مدين', 'الرصيد دائن', 'مجموع مدين', 'مجموع دائن'],
  [cd, cc, td, tc],
];
const invoice = row({ 'صافي مدين': 0, 'صافي دائن': 0, 'مدين': 100, 'دائن': 0, 'تاريخ السند': '2026-01-01', 'رقم السند': 1, 'نوع السند': 'فاتورة بيع' });

// الرصيد الافتتاحي بأعمدة الصافي فقط (عمودا مدين/دائن صفر): الدائن يظهر سالباً بالملف الحقيقي → يُحسم بمطابقة الرصيد الختامي
const credit = await parse([
  row({ 'صافي دائن': -500, 'البيان': 'رصيد لتاريخه' }), invoice, ...footer(0, 400, 100, 0),
]);
assert.equal(credit.openingBalanceCredit, 500, 'افتتاحي دائن 500 (500 دائن + 100 مدين = 400 دائن)');
assert.equal(credit.openingBalanceDebit, 0);

// افتتاحي مدين بعمود صافي مدين: 300 + 100 = 400 مدين
const debit = await parse([
  row({ 'صافي مدين': 300, 'البيان': 'رصيد لتاريخه' }), invoice, ...footer(400, 0, 100, 0),
]);
assert.equal(debit.openingBalanceDebit, 300);
assert.equal(debit.openingBalanceCredit, 0);

// عمودا مدين/دائن الصريحان بالصف الافتتاحي يبقيان المرجع كما كان
const explicit = await parse([
  row({ 'مدين': 250, 'البيان': 'رصيد لتاريخه' }), invoice, ...footer(350, 0, 100, 0),
]);
assert.equal(explicit.openingBalanceDebit, 250);
assert.equal(explicit.openingBalanceCredit, 0);

// بلا رصيد افتتاحي إطلاقاً: صفر
const none = await parse([row({ 'البيان': 'رصيد لتاريخه' }), invoice, ...footer(100, 0, 100, 0)]);
assert.equal(none.openingBalanceDebit + none.openingBalanceCredit, 0);

console.log('customerLegacyStatementOpening tests passed');
