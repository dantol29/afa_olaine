import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, mock, test } from "node:test";

import { createSessionToken, SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS, verifySessionToken } from "@/lib/auth";

const NOW = Date.UTC(2026, 9, 1, 12);

afterEach(() => mock.timers.reset());

/** Runs `action` with SESSION_SECRET set to `secret` (or unset), restoring the test value afterwards. */
async function withSecret<T>(secret: string | undefined, action: () => Promise<T>): Promise<T> {
  const original = process.env.SESSION_SECRET;
  if (secret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = secret;
  try {
    return await action();
  } finally {
    process.env.SESSION_SECRET = original;
  }
}

const sign = (payload: string) => `${payload}.${createHmac("sha256", process.env.SESSION_SECRET!).update(payload).digest("base64url")}`;

describe("session tokens", () => {
  test("a fresh token names the user and the session version, and is valid until it expires", async () => {
    mock.timers.enable({ apis: ["Date"], now: NOW });
    const token = await createSessionToken(7, 3);
    const expected = { userId: 7, sessionVersion: 3, expiresAt: NOW + SESSION_MAX_AGE_SECONDS * 1000 };
    assert.deepEqual(await verifySessionToken(token), expected);

    mock.timers.tick(SESSION_MAX_AGE_SECONDS * 1000);
    assert.deepEqual(await verifySessionToken(token), expected);
    mock.timers.tick(1);
    assert.equal(await verifySessionToken(token), null);
  });

  test("a token with a changed user, version, expiry or signature is rejected", async () => {
    const token = await createSessionToken(7, 3);
    const parts = token.split(".");
    for (const index of [1, 2, 3]) {
      const changed = parts.map((part, at) => (at === index ? String(Number(part) + 1) : part)).join(".");
      assert.equal(await verifySessionToken(changed), null, `part ${index}`);
    }
    const signature = parts[4];
    const flipped = signature.startsWith("A") ? `B${signature.slice(1)}` : `A${signature.slice(1)}`;
    assert.equal(await verifySessionToken([...parts.slice(0, 4), flipped].join(".")), null);
  });

  test("a token of the shared-password site is rejected, though signed with the same secret", async () => {
    const old = sign(String(Date.now() + 60_000));
    assert.equal(await verifySessionToken(old), null);
    assert.notEqual(SESSION_COOKIE_NAME, "fko_admin_session", "and its cookie is not read at all");
    // Nor any other layout with a good signature.
    assert.equal(await verifySessionToken(sign(`v1.1.1.${Date.now() + 60_000}`)), null);
    assert.equal(await verifySessionToken(sign(`v2.1.1.1.${Date.now() + 60_000}`)), null);
  });

  test("a token signed with another secret is rejected", async () => {
    const token = await withSecret("another-secret", () => createSessionToken(1, 1));
    assert.equal(await verifySessionToken(token), null);
  });

  test("garbage and missing tokens are rejected without throwing", async () => {
    const future = String(Date.now() + 60_000);
    for (const token of [undefined, "", ".", "abc", `${future}.abc`, `v2.1.1.${future}.`, `v2.1.1.${future}.!!!`, `v2.x.1.${future}.abc`, `v2..1.${future}.abc`]) {
      assert.equal(await verifySessionToken(token), null, String(token));
    }
  });

  test("without SESSION_SECRET no token is issued and none is accepted", async () => {
    const token = await createSessionToken(1, 1);
    await withSecret(undefined, async () => {
      await assert.rejects(createSessionToken(1, 1), /SESSION_SECRET/);
      assert.equal(await verifySessionToken(token), null);
    });
  });
});

test("what the proxy loads never reaches the database", () => {
  const imports = (file: string) => [...readFileSync(path.join(process.cwd(), file), "utf8").matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(imports("src/proxy.ts").sort(), ["@/lib/admin-only", "@/lib/auth", "next/server"]);
  assert.deepEqual(imports("src/lib/auth.ts"), []);
  // The maintenance page takes its few colours from a file that itself imports nothing.
  assert.deepEqual(imports("src/lib/admin-only.ts"), ["./colours"]);
  assert.deepEqual(imports("src/lib/colours.ts"), []);
});
