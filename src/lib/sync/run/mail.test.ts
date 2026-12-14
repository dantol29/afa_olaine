import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import { sources, syncRuns } from "@/db/schema";
import { readRunMailFacts, type RunMailFact } from "@/lib/sync/run/history";
import { buildRunMail, deliverRunMail, NO_ADDRESS_TEXT } from "@/lib/sync/run/mail";
import { createFileDatabases, createHarness, type Database, type Harness, MINUTE, START } from "@/lib/sync/run/run-test-support";
import { beginSourceRun, finishRun, finishSourceRun, RunExpiredError, type RunHandle, startRun, WRITE_RIGHT_MS } from "@/lib/sync/run/runs";
import { completeRun } from "@/lib/sync/run/start";

let main: Database;
let harness: Harness;
let sourceIds: number[];

const fact = (values: Partial<RunMailFact> = {}): RunMailFact => ({ sourceId: 1, proposalsCount: 0, errorText: null, newErrorSeries: false, ...values });
const mailRow = async (runId: number) => (await main.select().from(syncRuns).where(eq(syncRuns.id, runId)))[0];

before(async () => {
  const databases = await createFileDatabases();
  main = databases.main;
  const created = await main.insert(sources).values([
    { entryId: databases.data.entries.first, type: "lff", isEnabled: true, createdAt: START },
    { entryId: databases.data.entries.second, type: "lff", isEnabled: true, createdAt: START },
  ]).returning();
  sourceIds = created.map((source) => source.id);
});

beforeEach(async () => {
  await main.delete(syncRuns);
  harness = createHarness(main);
});

async function begin(): Promise<RunHandle> {
  const run = await startRun(harness.deps, null);
  assert.ok(!("refused" in run));
  return run;
}

/** A source row that created proposals in this run. */
async function sourceWithProposals(run: RunHandle, sourceId: number, proposalsCount: number) {
  const source = await beginSourceRun(harness.deps, run, sourceId);
  await finishSourceRun(harness.deps, run, source, { status: "success", addedCount: 0, autoChangedCount: 0, proposalsCount });
}

describe("text of the letter", () => {
  test("no reason, no letter: nothing new and no new series of errors", () => {
    assert.equal(buildRunMail({ startedAt: START, facts: [] }), null);
    assert.equal(buildRunMail({ startedAt: START, facts: [fact(), fact({ errorText: "lapa 2 nav nolasīta: HTTP 503", newErrorSeries: false })] }), null);
  });

  test("new proposals and a new series of errors are two sections of one letter", () => {
    const mail = buildRunMail({
      startedAt: START,
      facts: [fact({ proposalsCount: 2 }), fact({ sourceId: 2, errorText: "notThisPage cid 5001≠5002", newErrorSeries: true })],
      labels: new Map([[1, "Black"]]),
    });
    assert.ok(mail);
    assert.equal(mail.subject, "AFA Olaine: nepieciešama jūsu atbilde (2)", "what to do comes first");
    assert.match(mail.text, /^Ielāde sākta 2026-06-01 12:00\./, "Riga time: summer is UTC+3");
    assert.match(mail.text, /atbilde: 2\.\n- Black: 2\nJautājumi: https?:\/\/[^\s]+\/admin\/ielade\/parbaude\nIeteikumi: https?:\/\/[^\s]+\/admin\/ielade\/ieteikumi/);
    assert.match(mail.text, /Ielādes kļūda.*:\n- Avots 2: notThisPage cid 5001≠5002\nVēsture: https?:\/\/[^\s]+\/admin\/ielade\/vesture/);
    assert.equal(buildRunMail({ startedAt: START, facts: [fact({ errorText: "x", newErrorSeries: true })] })?.subject, "AFA Olaine: ielādes kļūda");
  });

  test("an error that goes on is not a reason; a new one is", () => {
    assert.equal(buildRunMail({ startedAt: START, facts: [fact({ errorText: "x", newErrorSeries: false })] }), null);
    assert.ok(buildRunMail({ startedAt: START, facts: [fact({ errorText: "x", newErrorSeries: true })] }));
  });
});

describe("one letter per run", () => {
  test("a reason: exactly one send, status sent; asking again sends nothing", async () => {
    const run = await begin();
    await sourceWithProposals(run, sourceIds[0], 1);
    const letter = { subject: "Ielāde", text: "Teksts" };
    assert.equal(await deliverRunMail(harness.deps, run, letter), "sent");
    assert.equal(await deliverRunMail(harness.deps, run, letter), "already", "the same run never writes twice");
    assert.equal(harness.sent.length, 1);
    assert.deepEqual([harness.sent[0].to, (await mailRow(run.runId)).emailStatus], ["tech@example.com", "sent"]);
    assert.equal((await completeRun(harness.deps, run)).mail, "already", "nor does the end of the run");
    assert.equal(harness.sent.length, 1);
  });

  test("a failed send is recorded with its reason", async () => {
    harness.mailResult = { sent: false, error: "SMTP nav konfigurēts" };
    const run = await begin();
    await sourceWithProposals(run, sourceIds[0], 1);
    assert.equal((await completeRun(harness.deps, run)).mail, "failed");
    const row = await mailRow(run.runId);
    assert.deepEqual([row.emailStatus, row.emailError], ["failed", "SMTP nav konfigurēts"]);
  });

  test("no reason: sendMail is not called and the status stays empty", async () => {
    const run = await begin();
    await sourceWithProposals(run, sourceIds[0], 0);
    assert.equal((await completeRun(harness.deps, run)).mail, "none");
    assert.equal(harness.sent.length, 0);
    assert.equal((await mailRow(run.runId)).emailStatus, null);
  });

  test("no enabled connections: success, zeros, no letter", async () => {
    const run = await begin();
    const done = await completeRun(harness.deps, run);
    assert.deepEqual(done, { summary: { status: "success", addedCount: 0, autoChangedCount: 0, proposalsCount: 0 }, mail: "none" });
    assert.equal(harness.sent.length, 0);
    assert.deepEqual(harness.points, ["beforeFinish"]);
  });

  test("the hour runs out after the letter went out: status not saved, then unknown, no second send", async () => {
    const run = await begin();
    await sourceWithProposals(run, sourceIds[0], 1);
    harness.hooks.mailAccepted = () => {
      harness.clock = START + WRITE_RIGHT_MS + MINUTE;
    };
    await assert.rejects(completeRun(harness.deps, run), RunExpiredError, "the summary is not written either");
    assert.equal(harness.sent.length, 1);
    assert.deepEqual([(await mailRow(run.runId)).emailStatus, (await mailRow(run.runId)).status], ["reserved", "running"]);

    const next = await startRun(harness.deps, null);
    assert.ok(!("refused" in next));
    assert.deepEqual([(await mailRow(run.runId)).emailStatus, (await mailRow(run.runId)).status], ["unknown", "error"]);
    assert.equal(await deliverRunMail(harness.deps, run, { subject: "again", text: "again" }).catch((error: unknown) => error instanceof RunExpiredError ? "expired" : "other"), "expired");
    assert.equal(harness.sent.length, 1, "the old run never sends a second letter");
  });

  test("the hour runs out before the letter is reserved: nothing is sent", async () => {
    const run = await begin();
    await sourceWithProposals(run, sourceIds[0], 1);
    harness.clock = START + WRITE_RIGHT_MS + MINUTE;
    await assert.rejects(completeRun(harness.deps, run), RunExpiredError);
    assert.equal(harness.sent.length, 0);
    assert.equal((await mailRow(run.runId)).emailStatus, null);
  });

  test("no NOTIFY_EMAIL: recorded as failed, nothing sent, the club's contact address is not used", async () => {
    harness.deps.mailTo = null;
    const run = await begin();
    await sourceWithProposals(run, sourceIds[0], 1);
    assert.equal((await completeRun(harness.deps, run)).mail, "failed");
    assert.equal(harness.sent.length, 0);
    assert.equal((await mailRow(run.runId)).emailError, NO_ADDRESS_TEXT);
  });

  test("the mailer throwing is a failed letter, not a crash", async () => {
    harness.deps.sendMail = async () => {
      throw new Error("socket closed");
    };
    const run = await begin();
    await sourceWithProposals(run, sourceIds[0], 1);
    assert.equal((await completeRun(harness.deps, run)).mail, "failed");
    assert.equal((await mailRow(run.runId)).emailError, "socket closed");
  });
});

describe("what the letter is built from", () => {
  test("an error begins a series unless the previous finished row of the connection had the same error", async () => {
    const failing = async (text: string, proposals = 0) => {
      const run = await begin();
      const source = await beginSourceRun(harness.deps, run, sourceIds[0]);
      await finishSourceRun(harness.deps, run, source, { status: "error", addedCount: 0, autoChangedCount: 0, proposalsCount: proposals, errorText: text });
      await finishRun(harness.deps, run);
      harness.clock += 30 * MINUTE;
      return (await readRunMailFacts(main, run.runId))[0];
    };
    assert.equal((await failing("HTTP 503")).newErrorSeries, true, "no earlier row");
    assert.equal((await failing("HTTP 503")).newErrorSeries, false, "the same error again");
    assert.equal((await failing("HTTP 404")).newErrorSeries, true, "another text");
    const ok = await begin();
    await sourceWithProposals(ok, sourceIds[0], 0);
    await finishRun(harness.deps, ok);
    harness.clock += 30 * MINUTE;
    assert.equal((await failing("HTTP 404")).newErrorSeries, true, "a success in between ends the series");
  });
});
