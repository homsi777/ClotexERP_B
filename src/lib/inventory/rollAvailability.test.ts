import assert from 'node:assert/strict';
import {
  summarizeRollAvailability,
  getRollLengthMeters,
  isRollApplicableToSalesInvoice,
  isRollAvailableForSale,
  rollNeedsLengthCompletionFromInvoice,
} from './rollAvailability';

const availableWithLength = { status: 'AVAILABLE', length_m: 25.5 };
const availableZeroLength = { status: 'AVAILABLE', length_m: 0 };
const soldRoll = { status: 'SOLD', length_m: 10 };

assert.equal(isRollAvailableForSale(availableWithLength), true);
assert.equal(isRollAvailableForSale(availableZeroLength), false);
assert.equal(isRollApplicableToSalesInvoice(availableWithLength), true);
assert.equal(isRollApplicableToSalesInvoice(availableZeroLength), true);
assert.equal(isRollApplicableToSalesInvoice(soldRoll), false);
assert.equal(rollNeedsLengthCompletionFromInvoice(availableZeroLength), true);
assert.equal(rollNeedsLengthCompletionFromInvoice(availableWithLength), false);
assert.equal(getRollLengthMeters({ meters: '12.5' }), 12.5);

const sum = summarizeRollAvailability([
  { status: 'AVAILABLE', length_m: '50' }, { status: 'RESERVED', length_m: '30' }, { status: 'SOLD', length_m: '10' },
  { status: 'AVAILABLE', length_m: '40', entry_basis: 'WEIGHT', actual_weight_kg: '24.5' }, { status: 'RESERVED', length_m: '0' }, { status: 'DAMAGED', length_m: '9' },
]);
assert.deepEqual(sum.rolls, { physical: 3, reserved: 1, available: 2 });
assert.deepEqual(sum.meters, { physical: 80, reserved: 30, available: 50 });
assert.deepEqual(sum.kg, { physical: 24.5, reserved: 0, available: 24.5 });
assert.equal(sum.rolls.physical, sum.rolls.reserved + sum.rolls.available);

console.log('rollAvailability tests passed');
