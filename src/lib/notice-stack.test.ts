import assert from "node:assert/strict";
import { test } from "node:test";

import { addNotice, MAX_NOTICES, removeNotice, type Notice } from "./notice-stack";

const notice = (id: number, text = `text ${id}`): Notice => ({ id, text });

test("a new notice goes on top and the older ones keep their order below it", () => {
  const stack = addNotice(addNotice([], notice(1)), notice(2));
  assert.deepEqual(stack.map((item) => item.id), [2, 1]);
});

test("the same text twice in a row is shown once", () => {
  const stack = addNotice(addNotice([], notice(1, "Saglabāts.")), notice(2, "Saglabāts."));
  assert.deepEqual(stack.map((item) => item.id), [1]);
});

test("the same text after a different one is shown again", () => {
  let stack = addNotice([], notice(1, "Saglabāts."));
  stack = addNotice(stack, notice(2, "Dzēsts."));
  stack = addNotice(stack, notice(3, "Saglabāts."));
  assert.deepEqual(stack.map((item) => item.id), [3, 2, 1]);
});

test("removing one notice leaves the others in order", () => {
  const stack = [notice(3), notice(2), notice(1)];
  assert.deepEqual(removeNotice(stack, 1).map((item) => item.id), [3, 2]);
  assert.deepEqual(removeNotice(stack, 2).map((item) => item.id), [3, 1]);
  assert.deepEqual(removeNotice(stack, 99).map((item) => item.id), [3, 2, 1]);
});

test("only the newest few are kept", () => {
  let stack: Notice[] = [];
  for (let id = 1; id <= MAX_NOTICES + 2; id += 1) stack = addNotice(stack, notice(id));
  assert.equal(stack.length, MAX_NOTICES);
  assert.equal(stack[0].id, MAX_NOTICES + 2);
  assert.equal(stack.at(-1)?.id, 3);
});
