import assert from 'node:assert/strict';
import { runInBatches } from './runInBatches.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function testNoLossNoDuplicatesAndOrder() {
  const ids = Array.from({ length: 50 }, (_, i) => `c${i}`);
  const seen: string[] = [];
  const res = await runInBatches(ids, 3, async (id, i) => { await sleep(Math.random() * 5); seen.push(id); return `${id}:${i}`; });
  assert.equal(seen.length, 50, 'every statement requested once');
  assert.equal(new Set(seen).size, 50, 'no duplicates');
  assert.deepEqual(res, ids.map((id, i) => `${id}:${i}`), 'results keep input order');
}

async function testNeverMoreThanThreeInFlight() {
  let inFlight = 0, peak = 0;
  await runInBatches(Array.from({ length: 20 }, (_, i) => i), 3, async () => {
    inFlight += 1; peak = Math.max(peak, inFlight);
    await sleep(3);
    inFlight -= 1;
  });
  assert.equal(peak, 3, 'concurrency capped at 3');
}

async function testCancelStopsNewBatchesOnly() {
  let started = 0, stop = false;
  const res = await runInBatches([1, 2, 3, 4, 5, 6, 7, 8, 9], 3, async (n) => { started += 1; if (n === 3) stop = true; return n; }, () => stop);
  assert.equal(started, 3, 'only the first batch started');
  assert.deepEqual(res.slice(0, 3), [1, 2, 3]);
  assert.ok(res.slice(3).every((x) => x === undefined));
}

async function testWorkerErrorHandledPerRowKeepsOthers() {
  const res = await runInBatches(['a', 'b', 'c', 'd'], 3, async (x) => { try { if (x === 'b') throw new Error('x'); return 'ok'; } catch { return 'failed'; } });
  assert.deepEqual(res, ['ok', 'failed', 'ok', 'ok'], 'a failed statement does not drop the others');
}

async function testEdgeSizes() {
  assert.deepEqual(await runInBatches([], 3, async (x) => x), []);
  assert.deepEqual(await runInBatches([1, 2], 0, async (x) => x), [1, 2], 'size<1 falls back to 1');
  assert.deepEqual(await runInBatches([1, 2], 10, async (x) => x), [1, 2]);
}

await testNoLossNoDuplicatesAndOrder();
await testNeverMoreThanThreeInFlight();
await testCancelStopsNewBatchesOnly();
await testWorkerErrorHandledPerRowKeepsOthers();
await testEdgeSizes();
console.log('runInBatches tests passed');
