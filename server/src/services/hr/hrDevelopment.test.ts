import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ageOn, computeWageStructure, pickEffectiveWage } from './wageStructure.js';
import { isWithinService, proratedComprehensive, serviceInMonth } from './servicePeriod.js';
import { validateLeaveApproval } from './leaveApproval.js';

test('wage structure: comprehensive mode splits basic/incentives without adding on top', () => {
  const w = computeWageStructure({ mode: 'COMPREHENSIVE', comprehensive: 10000, baseSharePercent: 75 });
  assert.deepEqual([w.basic, w.incentives, w.regularity, w.quality], [7500, 2500, 875, 1625]);
  assert.equal(w.basic + w.transport + w.other + w.regularity + w.quality, w.comprehensive);
  // بدل الانتقال يُقتطع من الشامل لا يُضاف فوقه
  const t = computeWageStructure({ mode: 'COMPREHENSIVE', comprehensive: 10000, transport: 1000, other: 500, baseSharePercent: 80 });
  assert.equal(t.comprehensive, 10000);
  assert.equal(round(t.basic + t.transport + t.other + t.regularity + t.quality), 10000);
  assert.equal(t.basic, 6800);
  // بلا نسبة أساسي: كل الباقي أساسي
  assert.equal(computeWageStructure({ mode: 'COMPREHENSIVE', comprehensive: 5000 }).basic, 5000);
  assert.throws(() => computeWageStructure({ mode: 'COMPREHENSIVE', comprehensive: 100, transport: 200 }), /أكبر من الأجر الشامل/);
});

test('wage structure: components mode computes the comprehensive wage', () => {
  const w = computeWageStructure({ mode: 'COMPONENTS', basic: 8000, transport: 500, other: 250, regularity: 400, quality: 850 });
  assert.equal(w.comprehensive, 10000);
  assert.equal(w.incentives, 1250);
  assert.throws(() => computeWageStructure({ mode: 'COMPONENTS', basic: -1 }), /غير صالحة/);
});

test('effective wage follows the dated history and keeps earlier periods', () => {
  const h = [
    { effectiveFrom: '2025-01-01', wage: 100000 },
    { effectiveFrom: '2026-07-01', wage: 150000 },
  ];
  assert.equal(pickEffectiveWage(h, '2026-06-30', 1), 100000);
  assert.equal(pickEffectiveWage(h, '2026-07-01', 1), 150000);
  assert.equal(pickEffectiveWage(h, '2024-12-31', 99), 99, 'قبل أول سجل: الاحتياطي');
});

test('age is computed from the birth date', () => {
  assert.equal(ageOn('1990-12-15', '2026-11-30'), 35);
  assert.equal(ageOn('1990-11-30', '2026-11-30'), 36);
  assert.equal(ageOn(null, '2026-11-30'), null);
});

test('service period: partial months, hire and termination in the same month', () => {
  const full = serviceInMonth(2026, 11, '2020-01-01', null);
  assert.equal(full.fullMonth, true);
  assert.equal(proratedComprehensive(13800, full), 13800);
  const part = serviceInMonth(2026, 11, '2026-11-11', '2026-11-20'); // 10 أيام
  assert.equal(part.serviceDays, 10);
  assert.equal(proratedComprehensive(13800, part), 4600);
  const none = serviceInMonth(2026, 11, '2026-12-01', null);
  assert.equal(none.serviceDays, 0);
  assert.equal(isWithinService('2026-11-10', '2026-11-11', '2026-11-20'), false);
  assert.equal(isWithinService('2026-11-21', '2026-11-11', '2026-11-20'), false);
  assert.equal(isWithinService('2026-11-15', '2026-11-11', '2026-11-20'), true);
  assert.equal(isWithinService('2026-11-15', null, null), true);
});

test('leave approval: manager approval at least one day before for planned leave only', () => {
  const base = { statusCode: 'ANNUAL', date: '2026-12-10', approvedBy: 'المدير' };
  assert.equal(validateLeaveApproval({ ...base, approvedOn: '2026-12-09' }), null);
  assert.match(validateLeaveApproval({ ...base, approvedOn: '2026-12-10' }) ?? '', /بيوم على الأقل/);
  assert.match(validateLeaveApproval({ ...base, approvedBy: '', approvedOn: '2026-12-01' }) ?? '', /المدير المباشر/);
  assert.equal(validateLeaveApproval({ statusCode: 'SICK', date: '2026-12-10' }), null);
  assert.equal(validateLeaveApproval({ statusCode: 'CASUAL', date: '2026-12-10' }), null);
  assert.equal(validateLeaveApproval({ statusCode: 'UNAUTH_ABSENCE', date: '2026-12-10' }), null);
});

function round(n: number) { return Math.round(n * 100) / 100; }
