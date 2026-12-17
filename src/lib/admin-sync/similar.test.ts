import assert from "node:assert/strict";
import { test } from "node:test";

import { similarByWord } from "./similar";

const items = ["Parauga FC Academy", "Rīgas Testa skola", "FK Piemērs", "Testa stadions 2"].map((name) => ({ name }));
const names = (name: string) => similarByWord(name, items).map((item) => item.name);

test("a shared word makes a name similar, without regard to diacritics and case", () => {
  assert.deepEqual(names("PARAUGA United"), ["Parauga FC Academy"]);
  assert.deepEqual(names("Rigas klubs"), ["Rīgas Testa skola"]);
});

test("legal forms, numbers and words like «stadions» do not", () => {
  assert.deepEqual(names("FK FC Cits 2"), []);
  assert.deepEqual(names("Cits stadions"), []);
});
