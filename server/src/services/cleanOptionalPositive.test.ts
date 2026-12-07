import assert from 'node:assert/strict';
import { cleanOptionalPositive } from './purchaseInvoiceService.js';

for (const v of [undefined, null, '', '  ', 0, '0', -3, 'abc', NaN]) assert.equal(cleanOptionalPositive(v), null, `null for ${String(v)}`);
assert.equal(cleanOptionalPositive(180), 180);
assert.equal(cleanOptionalPositive('149.5'), 149.5);
console.log('cleanOptionalPositive.test.ts: OK');
