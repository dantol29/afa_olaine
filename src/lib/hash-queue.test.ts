import assert from "node:assert/strict";
import { test } from "node:test";

import { createLimiter, HashQueueFull, MAX_ACTIVE_HASHES } from "@/lib/hash-queue";

test("at most the given number run at once, a bounded number waits, the rest are refused without running", async () => {
  assert.equal(MAX_ACTIVE_HASHES, 2);
  const run = createLimiter(2, 2);
  const release: (() => void)[] = [];
  let running = 0;
  let most = 0;
  let started = 0;
  const job = () => new Promise<void>((resolve) => {
    started += 1;
    running += 1;
    most = Math.max(most, running);
    release.push(() => { running -= 1; resolve(); });
  });
  const accepted = [run(job), run(job), run(job), run(job)];
  await assert.rejects(run(job), HashQueueFull);
  assert.equal(started, 2);
  for (let index = 0; index < accepted.length; index++) {
    release[index]();
    await accepted[index];
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(started, 4);
  assert.equal(most, 2);
});

test("a failed job frees its place", async () => {
  const run = createLimiter(1, 0);
  await assert.rejects(run(async () => { throw new Error("broken"); }), /broken/);
  assert.equal(await run(async () => 7), 7);
});

test("a full queue says so before anything is asked of it", async () => {
  const run = createLimiter(1, 0);
  assert.equal(run.isFull(), false);
  let release = () => {};
  const going = run(() => new Promise<void>((resolve) => { release = resolve; }));
  assert.equal(run.isFull(), true);
  release();
  await going;
  assert.equal(run.isFull(), false);
});
