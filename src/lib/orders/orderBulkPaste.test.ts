import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseOrderBulkPaste } from './orderBulkPaste.ts';

test('paste parser: header skipped, errors and duplicates flagged', () => {
  const rows = parseOrderBulkPaste('الخامة\tالدسان\tاللون\tكود اللون\tالكمية\nCOMO\t1003\tأسود\tV5\t1,000\nCOMO\t1003\tأسود\tV5\t500\nCOMO\t1003\t\t\t200\nCOMO\t1003\tبني\tV7\tabc');
  assert.equal(rows.length, 4);
  assert.equal(rows[0].qty, 1000); assert.equal(rows[0].error, undefined);
  assert.equal(rows[1].duplicate, true);
  assert.match(rows[2].error!, /اللون/);
  assert.match(rows[3].error!, /الكمية/);
});
