import assert from "node:assert/strict";
import { test } from "node:test";

import { mergeButtonsDisabled } from "./merge-buttons";

const READY = { canCheck: true, canMerge: true, checking: false, merging: false };

test("while one of «Pārbaudīt» and «Apvienot» runs, the other is off too", () => {
  assert.deepEqual(mergeButtonsDisabled(READY), { check: false, merge: false });
  assert.deepEqual(mergeButtonsDisabled({ ...READY, checking: true }), { check: true, merge: true });
  assert.deepEqual(mergeButtonsDisabled({ ...READY, merging: true }), { check: true, merge: true });
  assert.deepEqual(mergeButtonsDisabled({ ...READY, canCheck: false, canMerge: false }), { check: true, merge: true });
});
