import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { siteSettings, syncRuns } from "@/db/schema";
import { normalizePublicContactEmail } from "@/lib/public-contact-email";
import type { RunDeps } from "@/lib/sync/run/deps";
import type { RunMailFact } from "@/lib/sync/run/history";
import { assertRunAlive, type RunHandle, wholeRunAlive } from "@/lib/sync/run/runs";
import { withServiceWrite } from "@/lib/write/service-write";
import type { Executor } from "@/lib/write/table-keys";

// The letter of a run: at most one per run, sent after all writes. The status in the whole-run row goes
// reserved -> sent | failed; a run that is cut off between the two steps stays `reserved`, and the next lock turns it
// into `unknown`. Nothing sends a second letter after that, so a run never mails twice.

const SETTINGS_ID = 1;
const RIGA_TIME_ZONE = "Europe/Riga";
export const NO_ADDRESS_TEXT = "Nav kluba e-pasta adreses.";

export type RunMailInput = {
  startedAt: number;
  facts: readonly RunMailFact[];
  /** Readable names of connections by id; a connection without a name is called by its number. */
  labels?: ReadonlyMap<number, string>;
};

export type RunMail = { subject: string; text: string };

/** "HH:MM" of a moment on the Riga clock. */
export function formatRigaTime(at: number): string {
  return new Intl.DateTimeFormat("lv-LV", { timeZone: RIGA_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

function formatRigaDateTime(at: number): string {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: RIGA_TIME_ZONE }).format(at);
  return `${date} ${formatRigaTime(at)}`;
}

/**
 * The text of the letter, or null when there is no reason to write: no new proposal or question was created and no
 * connection began a series of errors. One letter, two sections.
 */
export function buildRunMail(input: RunMailInput): RunMail | null {
  const nameOf = (sourceId: number) => input.labels?.get(sourceId) ?? `Avots ${sourceId}`;
  const proposals = input.facts.filter((fact) => fact.proposalsCount > 0);
  const errors = input.facts.filter((fact) => fact.errorText !== null && fact.newErrorSeries);
  if (proposals.length === 0 && errors.length === 0) return null;

  const sections: string[] = [];
  if (proposals.length > 0) {
    sections.push([
      "Jauni priekšlikumi un jautājumi:",
      ...proposals.map((fact) => `- ${nameOf(fact.sourceId)}: ${fact.proposalsCount}`),
    ].join("\n"));
  }
  if (errors.length > 0) {
    sections.push([
      "Ielādes kļūdas (sākusies jauna kļūdu sērija):",
      ...errors.map((fact) => `- ${nameOf(fact.sourceId)}: ${fact.errorText}`),
    ].join("\n"));
  }
  return {
    subject: `AFA Olaine: ielāde ${formatRigaDateTime(input.startedAt)}`,
    text: [`Ielāde, sākta ${formatRigaDateTime(input.startedAt)}.`, ...sections].join("\n\n"),
  };
}

/** The club's address from the settings row of the given database; empty when the row is missing. */
export async function readNotificationAddress(executor: Executor): Promise<string | null> {
  const [row] = await executor.select({ email: siteSettings.email }).from(siteSettings).where(eq(siteSettings.id, SETTINGS_ID));
  const address = row ? normalizePublicContactEmail(row.email).trim() : "";
  return address === "" ? null : address;
}

export type MailOutcome =
  | "none"        // no reason to write: `sendMail` was not called
  | "sent"
  | "failed"     // the send failed, or there was no address to send to
  | "already"     // this run has a letter already (reserved, sent or failed): nothing was sent again
  | "unrecorded"; // the letter went out but the right to write ran out before its status was saved

/**
 * Reserve, send, record. Without a message `sendMail` is not called. A run that already holds a letter status
 * never sends again. The right to write is checked in both transactions; if it runs out after the letter has
 * gone, the status stays `reserved` and the next lock marks it `unknown`. No transaction is open while sending.
 */
export async function deliverRunMail(deps: RunDeps, run: RunHandle, mail: RunMail | null): Promise<MailOutcome> {
  if (mail === null) return "none";
  const address = await readNotificationAddress(deps.db);

  const reserved = await withServiceWrite(async (service, tx) => {
    const now = deps.now();
    await assertRunAlive(tx, run, now);
    const rows = await service.update(syncRuns)
      .set({ emailStatus: "reserved" })
      .where(and(wholeRunAlive(run.runId, now), isNull(syncRuns.emailStatus)))
      .returning({ id: syncRuns.id });
    return rows.length > 0;
  }, deps.db);
  if (!reserved) return "already";

  let result: Awaited<ReturnType<RunDeps["sendMail"]>>;
  if (address === null) result = { sent: false, error: NO_ADDRESS_TEXT };
  else {
    try {
      result = await deps.sendMail({ to: address, subject: mail.subject, text: mail.text });
    } catch (error) {
      result = { sent: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  await deps.checkpoint("mailAccepted");

  const recorded = await withServiceWrite(async (service) => {
    const rows = await service.update(syncRuns)
      .set(result.sent ? { emailStatus: "sent" } : { emailStatus: "failed", emailError: result.error })
      .where(and(wholeRunAlive(run.runId, deps.now()), eq(syncRuns.emailStatus, "reserved")))
      .returning({ id: syncRuns.id });
    return rows.length > 0;
  }, deps.db);
  if (!recorded) return "unrecorded";
  return result.sent ? "sent" : "failed";
}
