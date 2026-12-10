import "server-only";

import { db } from "@/db/client";
import { sendNotificationEmail } from "@/lib/mailer";
import { createHttpFetcher } from "@/lib/sync/fetch";
import { noCheckpoint, type RunDeps } from "@/lib/sync/run/deps";

/**
 * The real dependencies of one run: the site's database, the clock, its own HTTP fetcher (one per run, so the polite
 * pause between requests belongs to this run only), the mailer and the cache reset the starting action or route
 * passes in. Built fresh for every run.
 */
export function createRunDeps(resetCache: () => void): RunDeps {
  return {
    db,
    now: Date.now,
    fetcher: createHttpFetcher(),
    sendMail: (message) => sendNotificationEmail(message),
    mailTo: process.env.NOTIFY_EMAIL?.trim() || null,
    checkpoint: noCheckpoint,
    resetCache,
  };
}
