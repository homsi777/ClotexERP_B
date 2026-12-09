// تشغيل: esbuild src/lib/printing/reservationListColumns.test.ts --bundle --platform=node --format=esm --loader:.png=dataurl --outfile=out.mjs ثم node --test out.mjs (شعار png لا يحمّله tsx)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderReservationsListHtml, ALL_LIST_COLS } from './renderReservationDocs';

const row = (i: number) => ({ id: String(i), no: `RS00000${i}`, kind: 'RESERVATION', customerId: 'c', customerName: 'عميل', orderNo: null, createdAt: '2026-12-01T10:00:00Z', userName: 'موظف',
  warehouseNames: 'المستودع الرئيسي', materials: 2, rolls: 3, meters: 150, kg: 0, ageDays: 5, expiresOn: null, status: 'RESERVED', overdue: false, invoiceNo: null }) as never;
const sm = { customers: 1 } as never;

test('portrait list keeps warehouse/materials columns when selected (no forced drop)', () => {
  const html = renderReservationsListHtml([row(1), row(2)], sm, 'x', 'portrait', 'b', ALL_LIST_COLS);
  assert.match(html, /<th>المستودع<\/th>/); assert.match(html, /<th>الخامات<\/th>/);
  assert.match(html, /table class="list compact"/);
  assert.match(html, /المستودع الرئيسي/);
});
test('column selection: only chosen optional columns, total row stays aligned', () => {
  const html = renderReservationsListHtml([row(1), row(2)], sm, 'x', 'landscape', 'b', ['rolls', 'meters']);
  assert.ok(!html.includes('<th>المستودع</th>') && !html.includes('<th>الموظف</th>'));
  assert.match(html, /<th>رقم الحجز<\/th>/); assert.match(html, /<th>العميل<\/th>/);
  const ths = (html.match(/<th>/g) ?? []).length;
  const tot = html.match(/<tr class="tot">(.*?)<\/tr>/s)![1];
  const span = [...tot.matchAll(/colspan="(\d+)"/g)].reduce((a, m) => a + Number(m[1]), 0) + (tot.match(/<td class="(?:c|n)">/g) ?? []).length;
  assert.equal(span, ths, 'صف الإجمالي يغطي كل الأعمدة');
  assert.match(html, /<td class="c">6<\/td>/); assert.match(html, /300\.00/);
});
test('no totals columns selected → label spans whole row', () => {
  const html = renderReservationsListHtml([row(1)], sm, 'x', 'landscape', 'b', ['status']);
  assert.match(html, /<tr class="tot"><td colspan="\d+">الإجمالي العام/);
});
