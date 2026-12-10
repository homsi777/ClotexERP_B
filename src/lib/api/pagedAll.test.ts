import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergePages } from './pagedAll';

test('mergePages returns every row when the server caps pages at 100', async () => {
  const rows = Array.from({ length: 109 }, (_, i) => ({ id: i }));
  const calls: number[] = [];
  const res = await mergePages(async (page, pageSize) => {
    calls.push(page);
    return { data: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize };
  }, 1000);
  assert.equal(res.data.length, 109);
  assert.deepEqual(calls, [1, 2]);
  assert.equal(res.data[108].id, 108, 'the newest customer (109th) is no longer cut off');
});

test('mergePages honours a smaller wanted size', async () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ id: i }));
  const res = await mergePages(async (page, pageSize) => ({ data: rows.slice((page - 1) * pageSize, page * pageSize), total: 300, page, pageSize }), 150);
  assert.equal(res.data.length, 150);
});
