import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fmtDate, fmtDateTime } from './dateFormat.ts';

test('dates are always day/month/year with Latin digits', () => {
  assert.equal(fmtDate('2026-12-09'), '09/12/2026');
  assert.equal(fmtDate(new Date(2026, 0, 5)), '05/01/2026');
  assert.equal(fmtDate(''), ''); assert.equal(fmtDate(null), ''); assert.equal(fmtDate('غير تاريخ'), '');
  assert.equal(fmtDateTime(new Date(2026, 11, 9, 7, 5)), '09/12/2026 07:05');
  assert.equal(fmtDate('2026-12-09T23:30:00'), '09/12/2026');
});
