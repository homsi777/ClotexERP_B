import assert from 'node:assert/strict';
import { mergePages, PAGE_LOAD_FAILED } from './pagedAll.js';

type R = { data: unknown[]; total: number; page: number; pageSize: number };

async function testFailedFirstPageGivesClearMessageNotTypeError() {
  // خادم مزدحم يعيد جسم خطأ بلا data: كان يظهر «s.data is not iterable»
  await assert.rejects(
    mergePages(async () => ({ ok: false, message: 'timeout' }) as unknown as R, 500),
    (e: Error) => e.message === PAGE_LOAD_FAILED && !/iterable/.test(e.message),
  );
  await assert.rejects(mergePages(async () => undefined as unknown as R, 500), (e: Error) => e.message === PAGE_LOAD_FAILED);
}

async function testFailedLaterPageAlsoClear() {
  let calls = 0;
  await assert.rejects(
    mergePages(async (page) => (++calls === 1 ? { data: Array.from({ length: 100 }, (_, i) => i), total: 250, page, pageSize: 100 } : ({ ok: false } as unknown as R)), 250),
    (e: Error) => e.message === PAGE_LOAD_FAILED,
  );
}

async function testNormalMergeUnchanged() {
  const rows = Array.from({ length: 230 }, (_, i) => i);
  const res = await mergePages(async (page, size) => ({ data: rows.slice((page - 1) * size, page * size), total: rows.length, page, pageSize: size }), 1000);
  assert.deepEqual(res.data, rows, 'all rows, same order, none lost or duplicated');
  assert.equal(res.pageSize, 1000);
}

await testFailedFirstPageGivesClearMessageNotTypeError();
await testFailedLaterPageAlsoClear();
async function testRowsShape() {
  const all = Array.from({ length: 230 }, (_, i) => ({ id: i }));
  const res = await mergePages(async (page, size) => ({ ok: true, rows: all.slice((page - 1) * size, page * size), total: 230, page, pageSize: size }), 1000);
  assert.equal(res.rows.length, 230);
  assert.deepEqual(res.rows.map((r) => r.id), all.map((r) => r.id));
  assert.ok(!('data' in res));
}

await testNormalMergeUnchanged();
await testRowsShape();
console.log('pagedAllGuard tests passed');
