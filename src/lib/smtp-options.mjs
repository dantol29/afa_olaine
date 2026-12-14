// The mail server's settings: the one place for the site (src/lib/mailer.ts) and for the check command
// scripts/mail-test.mjs, which runs under bare Node on the host. Plain JavaScript with no imports, for that reason.

/** The port where the connection is encrypted from its first byte. */
const TLS_PORT = 465;
const THIS_MACHINE = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Transport options from SMTP_*; null when mail is not set up. The password only goes out over an encrypted
 * connection: from the start on port 465, else after STARTTLS, without which nothing is sent. A server on this very
 * machine (the local mail sink has no encryption) is the one exception: nothing crosses a network there.
 */
export function smtpOptions(env) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD } = env;
  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASSWORD) return null;
  const port = Number(SMTP_PORT);
  const secure = port === TLS_PORT;
  return {
    host: SMTP_HOST,
    port,
    secure,
    ...(secure || THIS_MACHINE.has(SMTP_HOST.toLowerCase()) ? {} : { requireTLS: true }),
    auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
  };
}
