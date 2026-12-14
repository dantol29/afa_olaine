// Sends one test letter with the site's own mail settings and says how it went. See docs/hosting.md.
//
//   npm run mail:test -- <address>
//
// On the host activate the site's environment first. Locally, with `npm run local:dev` running (it holds the mail sink):
//   node scripts/local/run.mjs node scripts/mail-test.mjs <address>
// It prints the server's port and whether the connection is encrypted; never the password.

import path from "node:path";
import { pathToFileURL } from "node:url";

import { smtpOptions } from "../src/lib/smtp-options.mjs";

const USAGE = "Usage: npm run mail:test -- <address>";
const ADDRESS = /^[^\s@,;<>]+@[^\s@,;<>]+$/;

function encryptionText(options) {
  if (options.secure) return "on (from the start of the connection)";
  return options.requireTLS ? "on (STARTTLS required)" : "not required (the mail server is this machine)";
}

/** Returns the exit code. `createTransport` is nodemailer's; tests give their own. */
export async function runMailTest(args, { env = process.env, log = console.log, createTransport }) {
  const [to] = args;
  if (args.length !== 1 || !ADDRESS.test(to)) {
    log(USAGE);
    return 1;
  }
  const options = smtpOptions(env);
  if (!options) {
    log("Mail is not set up: SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASSWORD are all needed. Nothing was sent.");
    return 1;
  }
  log(`Mail server port: ${options.port}. Encryption: ${encryptionText(options)}.`);
  try {
    await createTransport(options).sendMail({
      from: env.SMTP_USER,
      to,
      subject: "AFA Olaine: pasta pārbaude",
      text: "Šī ir pārbaudes vēstule no vietnes. Ja tā ir saņemta, pasts darbojas.",
    });
  } catch (error) {
    log(`Not sent: ${String(error instanceof Error ? error.message : error).replaceAll(env.SMTP_PASSWORD, "…")}`);
    return 1;
  }
  log("Sent. Check that the letter arrived.");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // As the database commands do: values from .env apply unless the environment already has them.
  await import("dotenv/config");
  const { default: nodemailer } = await import("nodemailer");
  process.exitCode = await runMailTest(process.argv.slice(2), { createTransport: (options) => nodemailer.createTransport(options) });
}
