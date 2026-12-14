import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, mock, test } from "node:test";

import { adminLoginLimits } from "@/db/schema";
import { clearLoginAttempts, reserveLoginAttempt } from "@/lib/rate-limit";
import { withServiceWrite } from "@/lib/write/service-write";
import { applySchema, db } from "../../test/db";

// The limits as the login form promises them ("Mēģini vēlreiz pēc 10 minūtēm"), restated independently of the code.
const WINDOW_MS = 10 * 60 * 1000;
const ADDRESS_ATTEMPTS = 5;
const LOGIN_ATTEMPTS = 10;

const attempt = (address: string, login = "janis") => reserveLoginAttempt({ address, login });

async function attempts(count: number, address: string, login = "janis"): Promise<number> {
  let allowed = 0;
  for (let index = 0; index < count; index++) if (await attempt(address, login)) allowed += 1;
  return allowed;
}

const clear = (address: string, login: string) => withServiceWrite((service) => clearLoginAttempts(service, { address, login }));
const rows = () => db.select().from(adminLoginLimits);

before(() => applySchema());

beforeEach(async () => {
  await db.delete(adminLoginLimits);
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 10, 1, 12) });
});

afterEach(() => mock.timers.reset());

describe("login rate limit", () => {
  test(`allows ${ADDRESS_ATTEMPTS} attempts per address in the window, whatever the login`, async () => {
    assert.equal(await attempts(ADDRESS_ATTEMPTS, "10.0.0.1"), ADDRESS_ATTEMPTS);
    assert.equal(await attempt("10.0.0.1"), false);
    assert.equal(await attempt("10.0.0.1", "another"), false);
    assert.equal(await attempt("10.0.0.2"), true, "another address has its own count");
  });

  test(`allows ${LOGIN_ATTEMPTS} attempts per login, whatever the address; another login is not touched`, async () => {
    for (let index = 0; index < LOGIN_ATTEMPTS; index++) assert.equal(await attempt(`10.0.1.${index}`), true, `attempt ${index + 1}`);
    assert.equal(await attempt("10.0.2.1"), false);
    assert.equal(await attempt("10.0.2.2", "another"), true);
  });

  test("a refused address adds nothing to the login's count", async () => {
    assert.equal(await attempts(50, "10.0.0.1"), ADDRESS_ATTEMPTS);
    assert.equal(await attempts(LOGIN_ATTEMPTS, "10.0.0.2"), ADDRESS_ATTEMPTS, "the login still had room");
  });

  test("concurrent attempts are each counted", async () => {
    const answers = await Promise.all(Array.from({ length: 12 }, () => attempt("10.0.0.1")));
    assert.equal(answers.filter(Boolean).length, ADDRESS_ATTEMPTS);
  });

  test("opens again once the window has passed, counted from the first attempt", async () => {
    await attempts(ADDRESS_ATTEMPTS, "10.0.0.1");
    mock.timers.tick(WINDOW_MS / 2);
    assert.equal(await attempt("10.0.0.1"), false, "a refused attempt must not extend the window");
    mock.timers.tick(WINDOW_MS / 2 - 1);
    assert.equal(await attempt("10.0.0.1"), false);
    mock.timers.tick(1);
    assert.equal(await attempts(ADDRESS_ATTEMPTS + 1, "10.0.0.1"), ADDRESS_ATTEMPTS);
  });

  test("a successful sign-in clears its address and its login, and no one else's", async () => {
    await attempts(ADDRESS_ATTEMPTS, "10.0.0.1");
    await attempts(ADDRESS_ATTEMPTS, "10.0.0.2", "another");
    await clear("10.0.0.1", "janis");
    assert.equal(await attempts(ADDRESS_ATTEMPTS + 1, "10.0.0.1"), ADDRESS_ATTEMPTS);
    assert.equal(await attempt("10.0.0.2", "another"), false);
  });

  test("the table holds neither addresses nor logins", async () => {
    await attempts(3, "198.51.100.23", "secret-person");
    const keys = (await rows()).map((row) => row.key);
    assert.equal(keys.length, 2);
    for (const key of keys) {
      assert.match(key, /^(ip|login):[\w-]{43}$/);
      assert.equal(/198\.51|secret-person/.test(key), false, key);
    }
  });

  test("removes expired rows so the table does not grow with every address", async () => {
    await attempt("10.0.0.1", "one");
    const first = (await rows()).map((row) => row.key);
    mock.timers.tick(WINDOW_MS);
    await attempt("10.0.0.2", "two");
    const keys = (await rows()).map((row) => row.key);
    assert.equal(keys.length, 2);
    assert.equal(keys.some((key) => first.includes(key)), false);
  });
});
