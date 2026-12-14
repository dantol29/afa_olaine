import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { syncRuns } from "@/db/schema";
import type { RunDeps } from "@/lib/sync/run/deps";
import type { RunMailFact } from "@/lib/sync/run/history";
import { assertRunAlive, type RunHandle, wholeRunAlive } from "@/lib/sync/run/runs";
import { getSiteUrl } from "@/lib/site-url";
import { withServiceWrite } from "@/lib/write/service-write";

// The letter of a run goes to the site's technical address (NOTIFY_EMAIL), never to the club's public contact
// address; without it nothing is sent. At most one per run, sent after all writes. The status in the whole-run row goes
// reserved -> sent | failed; a run that is cut off between the two steps stays `reserved`, and the next lock turns it
// into `unknown`. Nothing sends a second letter after that, so a run never mails twice.

const RIGA_TIME_ZONE = "Europe/Riga";
export const NO_ADDRESS_TEXT = "Nav paziņojumu adreses (NOTIFY_EMAIL).";

export type RunMailInput = {
  startedAt: number;
  facts: readonly RunMailFact[];
  /** Readable names of connections by id; a connection without a name is called by its number. */
  labels?: ReadonlyMap<number, string>;
};

export type RunMail = { subject: string; text: string };

// The links lead to the admin area of the site that sent the letter, so the configured address is used as it is
// (getSiteUrl maps the old test host to the public site, which has none of this site's questions).
function adminLink(path: string): string {
  try {
    return new URL(path, `${new URL(process.env.SITE_URL?.trim() ?? "").origin}/`).href;
  } catch {
    return new URL(path, `${getSiteUrl()}/`).href;
  }
}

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
 * connection began a series of errors or of partial reads. One letter, a section for each.
 */
export function buildRunMail(input: RunMailInput): RunMail | null {
  const nameOf = (sourceId: number) => input.labels?.get(sourceId) ?? `Avots ${sourceId}`;
  const proposals = input.facts.filter((fact) => fact.proposalsCount > 0);
  const errors = input.facts.filter((fact) => fact.errorText !== null && fact.newErrorSeries);
  const partials = input.facts.filter((fact) => (fact.partialText ?? null) !== null && fact.newErrorSeries);
  if (proposals.length === 0 && errors.length === 0 && partials.length === 0) return null;

  const total = proposals.reduce((sum, fact) => sum + fact.proposalsCount, 0);
  const sections: string[] = [];
  if (proposals.length > 0) {
    sections.push([
      `Jauni jautājumi un ieteikumi, kam nepieciešama jūsu atbilde: ${total}.`,
      ...proposals.map((fact) => `- ${nameOf(fact.sourceId)}: ${fact.proposalsCount}`),
      `Jautājumi: ${adminLink("/admin/ielade/parbaude")}`,
      `Ieteikumi: ${adminLink("/admin/ielade/ieteikumi")}`,
    ].join("\n"));
  }
  if (errors.length > 0) {
    sections.push([
      errors.length === 1 ? "Ielādes kļūda (sākusies jauna kļūdu sērija). Ja kļūda atkārtojas, pārbaudiet avotu un rakstiet izstrādātājam:" : "Ielādes kļūdas (sākusies jauna kļūdu sērija). Ja kļūdas atkārtojas, pārbaudiet avotus un rakstiet izstrādātājam:",
      ...errors.map((fact) => `- ${nameOf(fact.sourceId)}: ${fact.errorText}`),
      `Vēsture: ${adminLink("/admin/ielade/vesture")}`,
    ].join("\n"));
  }
  if (partials.length > 0) {
    sections.push([
      "Avots nolasīts tikai daļēji (jauns iemesls). Ja tas atkārtojas, pārbaudiet avotu un rakstiet izstrādātājam:",
      ...partials.map((fact) => `- ${nameOf(fact.sourceId)}: ${fact.partialText}`),
      `Vēsture: ${adminLink("/admin/ielade/vesture")}`,
    ].join("\n"));
  }
  const trouble = errors.length > 0 ? "AFA Olaine: ielādes kļūda" : "AFA Olaine: ielāde nolasīta daļēji";
  return {
    subject: proposals.length > 0 ? `AFA Olaine: nepieciešama jūsu atbilde (${total})` : trouble,
    text: [`Ielāde sākta ${formatRigaDateTime(input.startedAt)}.`, ...sections].join("\n\n"),
  };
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
  const address = deps.mailTo;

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
