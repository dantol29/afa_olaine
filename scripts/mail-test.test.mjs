import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { smtpOptions } from "../src/lib/smtp-options.mjs";
import { runMailTest } from "./mail-test.mjs";

const env = { SMTP_HOST: "mail.example.com", SMTP_PORT: "587", SMTP_USER: "web@example.com", SMTP_PASSWORD: "invented-secret" };

describe("mail settings", () => {
  test("port 465 is encrypted from the start, any other one must switch to encryption", () => {
    assert.deepEqual([smtpOptions({ ...env, SMTP_PORT: "465" }).secure, "requireTLS" in smtpOptions({ ...env, SMTP_PORT: "465" })], [true, false]);
    for (const port of ["587", "25", "2525"]) {
      const options = smtpOptions({ ...env, SMTP_PORT: port });
      assert.deepEqual([options.secure, options.requireTLS], [false, true], port);
    }
  });

  test("only a server on this machine may stay unencrypted", () => {
    assert.equal(smtpOptions({ ...env, SMTP_HOST: "127.0.0.1", SMTP_PORT: "2525" }).requireTLS, undefined);
    assert.equal(smtpOptions({ ...env, SMTP_HOST: "127.0.0.1.example.com" }).requireTLS, true);
  });

  test("a missing value means no mail", () => {
    for (const name of Object.keys(env)) assert.equal(smtpOptions({ ...env, [name]: "" }), null, name);
  });
});

describe("mail:test", () => {
  const run = async (args, values = env, fails) => {
    const lines = [];
    const sent = [];
    const createTransport = (options) => ({
      sendMail: async (message) => {
        if (fails) throw new Error(fails);
        sent.push({ options, message });
      },
    });
    const code = await runMailTest(args, { env: values, log: (line) => lines.push(line), createTransport });
    return { code, output: lines.join("\n"), sent };
  };

  test("sends one letter to the given address with the site's settings; prints the port and the encryption, no password", async () => {
    const result = await run(["owner@example.com"]);
    assert.equal(result.code, 0);
    assert.deepEqual([result.sent.length, result.sent[0].message.to, result.sent[0].options.requireTLS], [1, "owner@example.com", true]);
    assert.match(result.output, /port: 587\. Encryption: on/);
    assert.ok(!result.output.includes(env.SMTP_PASSWORD));
  });

  test("a failure is said without the password, with a failing exit code", async () => {
    const result = await run(["owner@example.com"], env, `bad credentials ${env.SMTP_PASSWORD}`);
    assert.equal(result.code, 1);
    assert.match(result.output, /Not sent: bad credentials/);
    assert.ok(!result.output.includes(env.SMTP_PASSWORD));
  });

  test("no address, two addresses or no settings: nothing is sent", async () => {
    for (const result of [await run([]), await run(["a@example.com,b@example.com"]), await run(["a@example.com", "b@example.com"]), await run(["a@example.com"], {})]) {
      assert.deepEqual([result.code, result.sent.length], [1, 0]);
    }
  });
});
