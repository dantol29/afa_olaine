import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

import { runSync } from "@/lib/sync/pipeline";
import type { RunDeps } from "@/lib/sync/run/deps";
import { type Schedule, startSyncRun } from "@/lib/sync/run/start";

// The schedule's address: one request starts one run of every connection and answers at once (the run goes on after
// the answer). The caller is a cron line, so there is no retry here: a refusal is an answer, and the next scheduled
// time tries again.

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
};
const BEARER_PREFIX = "Bearer ";

export const CRON_STATUS = { started: 202, unauthorized: 401, running: 409, busy: 503 } as const;

export type CronEnv = {
  /** The secret the caller must show; without it every request is refused. */
  secret: string | undefined;
  createDeps: () => RunDeps;
  /** Where the work goes after the answer (Next's `after`); tests collect it. */
  schedule?: Schedule;
};

const respond = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: NO_STORE_HEADERS });

/** Compares digests, so neither the length nor the content of the secret shows in the time taken. */
function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/**
 * The `Authorization: Bearer` secret. Deprecated: the old `?secret=` form, accepted only when no Authorization header
 * is sent, for a cron line that may still use it (a secret in an address ends up in logs). Remove it after the cron
 * line uses the Authorization header.
 */
function givenSecret(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization !== null) return authorization.startsWith(BEARER_PREFIX) ? authorization.slice(BEARER_PREFIX.length) : null;
  return new URL(request.url).searchParams.get("secret");
}

export async function handleCronSync(request: Request, env: CronEnv): Promise<Response> {
  const given = givenSecret(request);
  if (!env.secret || given === null || !sameSecret(given, env.secret)) return respond(CRON_STATUS.unauthorized, { error: "Unauthorized" });
  const result = await startSyncRun({ kind: "all" }, env.createDeps(), runSync, env.schedule);
  if ("runId" in result) return respond(CRON_STATUS.started, { status: "started", runId: result.runId });
  switch (result.refused) {
    case "running": return respond(CRON_STATUS.running, { status: "running", since: new Date(result.since).toISOString() });
    case "busy": return respond(CRON_STATUS.busy, { status: "busy" });
    // Only a run of one connection can be refused as "disabled"; the schedule always runs all of them.
    case "disabled": return respond(CRON_STATUS.busy, { status: "disabled" });
    default: return result satisfies never;
  }
}
