import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  DUMMY_PASSWORD_HASH, FORBIDDEN_PASSWORD_PARTS, generateTemporaryPassword, hashPassword, isValidLogin, loginLimitKey,
  normalizeLogin, passwordProblem, verifyPassword,
} from "@/lib/admin-credentials.mjs";

const GOOD = "Zils-kalns-77";

describe("password rules", () => {
  test("a password that meets them", () => {
    for (const password of [GOOD, "Ābele zied 5 reizes!", "Ключ-от-дома-9", "A1!bcdefghij", `A1!${"x".repeat(125)}`]) {
      assert.equal(passwordProblem(password, "someone"), null, password);
    }
  });

  test("length 12 to 128, counted in characters", () => {
    assert.match(passwordProblem("A1!bcdefghi", "x")!, /no 12 līdz 128/);
    assert.match(passwordProblem(`A1!${"x".repeat(126)}`, "x")!, /no 12 līdz 128/);
    assert.equal(passwordProblem(`A1!${"😀".repeat(125)}`, "x"), null, "a character outside the basic plane counts once");
    assert.match(passwordProblem("x".repeat(1_000_000), "x")!, /no 12 līdz 128/);
  });

  test("a capital, a digit and a symbol", () => {
    assert.match(passwordProblem("zils-kalns-77", "x")!, /lielajam burtam/);
    assert.match(passwordProblem("Zils-kalns-xx", "x")!, /ciparam/);
    assert.match(passwordProblem("Zilskalns 777", "x")!, /simbolam/, "a space is not a symbol");
    assert.match(passwordProblem("Zilskalnsā777", "x")!, /simbolam/, "an accented letter is a letter");
    assert.match(passwordProblem("Zilskalnsā777".normalize("NFD"), "x")!, /simbolam/, "also typed as two code points");
    assert.equal(passwordProblem("Жёлтый-дом-77", "x"), null, "a capital of any alphabet");
  });

  test("not the login, and none of the club's words in any letter case", () => {
    assert.match(passwordProblem("Zils.Kalns-77", "zils.kalns-77")!, /sakrist ar lietotājvārdu/);
    for (const word of FORBIDDEN_PASSWORD_PARTS) {
      assert.match(passwordProblem(`Qx-7-${word.toUpperCase()}-zzzzz`, "x")!, /nedrīkst saturēt/, word);
    }
    assert.deepEqual(FORBIDDEN_PASSWORD_PARTS, ["olain", "stadion", "afa", "futbol", "football", "олайн", "стадион", "афа", "футбол"]);
  });

  test("temporary passwords meet the rules, differ and avoid look-alike characters", () => {
    const made = new Set<string>();
    for (let index = 0; index < 2000; index++) {
      const password = generateTemporaryPassword("someone");
      assert.equal(passwordProblem(password, "someone"), null, password);
      assert.match(password, /^[A-Z][a-z2-9]{3}-[a-z2-9]{4}-[a-z2-9]{4}$/);
      assert.doesNotMatch(password, /[ilo01ILO]/);
      made.add(password);
    }
    assert.equal(made.size, 2000);
  });
});

describe("password hashes", () => {
  test("a salted scrypt hash with its parameters in the string", async () => {
    const first = await hashPassword(GOOD);
    const second = await hashPassword(GOOD);
    assert.match(first, /^scrypt\$32768\$8\$1\$[\w-]{22}\$[\w-]{43}$/);
    assert.notEqual(first, second);
    assert.equal(first.includes(GOOD), false);
    assert.equal(await verifyPassword(GOOD, first), true);
    assert.equal(await verifyPassword(GOOD, second), true);
    assert.equal(await verifyPassword(`${GOOD}x`, first), false);
    assert.equal(await verifyPassword("", first), false);
  });

  test("the same letters typed as one or two code points match", async () => {
    const stored = await hashPassword("Ābele-zied-55".normalize("NFC"));
    assert.equal(await verifyPassword("Ābele-zied-55".normalize("NFD"), stored), true);
  });

  test("an oversized password, an unreadable hash and the dummy match nothing", async () => {
    await assert.rejects(hashPassword("x".repeat(129)), /too long/);
    assert.equal(await verifyPassword("x".repeat(129), await hashPassword(GOOD)), false);
    for (const stored of ["", "unusable", "scrypt$3$8$1$aa$bb", `scrypt$${2 ** 30}$8$1$aaaa$${"b".repeat(43)}`]) {
      assert.equal(await verifyPassword(GOOD, stored), false, stored);
    }
    assert.match(DUMMY_PASSWORD_HASH, /^scrypt\$32768\$8\$1\$/);
    assert.equal(await verifyPassword(GOOD, DUMMY_PASSWORD_HASH), false);
  });
});

describe("logins and attempt keys", () => {
  test("trimmed, lower-cased, limited and of the database's characters", () => {
    assert.equal(normalizeLogin("  Janis.B_2-x "), "janis.b_2-x");
    assert.equal(isValidLogin("janis.b_2-x"), true);
    for (const login of ["", "jānis", "a b", "a@b", "x".repeat(65)]) assert.equal(isValidLogin(login), false, login);
    assert.equal(normalizeLogin("x".repeat(100_000)).length, 65);
  });

  test("a key shows neither the value nor, without the secret, which value it is", () => {
    const key = loginLimitKey("login", "janis", "secret-a");
    assert.match(key, /^login:[\w-]{43}$/);
    assert.equal(key.includes("janis"), false);
    assert.equal(key, loginLimitKey("login", "janis", "secret-a"));
    assert.notEqual(key, loginLimitKey("login", "janis", "secret-b"));
    assert.notEqual(key.split(":")[1], loginLimitKey("ip", "janis", "secret-a").split(":")[1]);
    assert.throws(() => loginLimitKey("ip", "x", undefined), /SESSION_SECRET/);
  });
});

test("a forbidden word stays forbidden in wide letters or with an invisible character inside", () => {
  for (const password of ["Zils-ＡＦＡ-kalns-7", "Zils-af\u200ba-kalns-7"]) {
    assert.match(String(passwordProblem(password, "paraugs.p")), /nedrīkst saturēt/);
  }
});
