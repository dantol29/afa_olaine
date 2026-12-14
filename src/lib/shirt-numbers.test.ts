import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { sharedNumberWarnings } from "./shirt-numbers";

describe("two players with one shirt number", () => {
  test("each shared number is named with its players; empty numbers do not count", () => {
    assert.deepEqual(sharedNumberWarnings([
      { name: "Anna", number: "9" }, { name: "Līga", number: 9 }, { name: "Ieva", number: "" }, { name: "Marta", number: null }, { name: "Zane", number: "10" },
    ]), ["Uzmanību: numurs 9 ir vairākiem spēlētājiem: Anna, Līga. Saglabāt var."]);
    assert.deepEqual(sharedNumberWarnings([{ name: "Anna", number: "1" }, { name: "Līga", number: "2" }]), []);
    assert.match(sharedNumberWarnings([{ name: "A", number: 4 }, { name: "B", number: 4 }], "AFA Olaine")[0], /^Uzmanību: AFA Olaine — numurs 4/);
  });
});
