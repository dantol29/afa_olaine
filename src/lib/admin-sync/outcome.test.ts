import assert from "node:assert/strict";
import { test } from "node:test";

import { ANSWER_TEXTS, type ProposalView } from "@/lib/sync/proposals/answer";
import { answerOutcome, answersOutcome, formatClock, OUTCOME_TEXTS, startOutcome } from "./outcome";

const view = (id: number): ProposalView => ({
  id, sourceId: 1, gameId: null, kind: "unknown_venue", subjectKey: "venue:lff|X", message: "", status: "open", before: null, after: null, version: "v", entryId: null,
});

test("an answer: done, stale (the screen reloads), refused with its text, or an error message", () => {
  assert.deepEqual(answerOutcome({ ok: true }), { ok: true, message: OUTCOME_TEXTS.answered });
  assert.deepEqual(answerOutcome({ ok: true }, true), { ok: true, message: OUTCOME_TEXTS.rejected });
  assert.deepEqual(answerOutcome({ stale: { current: view(1) } }), { ok: false, stale: true, staleIds: [1], message: ANSWER_TEXTS.stale });
  for (const refusal of ["disabled", "missing", "unsupported", "address"] as const) {
    assert.deepEqual(answerOutcome({ refused: refusal }), { ok: false, message: ANSWER_TEXTS[refusal] });
  }
  assert.deepEqual(answerOutcome({ error: "Norādiet spēles laiku." }), { ok: false, message: "Norādiet spēles laiku." });
});

test("a batch: the failing question is named, and nothing saved is said", () => {
  assert.deepEqual(answersOutcome({ ok: { applied: 3 } }), { ok: true, message: OUTCOME_TEXTS.batch(3) });
  assert.deepEqual(answersOutcome({ ok: { applied: 2 } }, "created"), { ok: true, message: OUTCOME_TEXTS.createdAll(2) });
  const error = answersOutcome({ error: "Tāds pretinieks jau ir: izvēlieties to.", proposalId: 12 });
  assert.equal(error.ok, false);
  assert.equal(error.proposalId, 12);
  assert.match(error.message, /^Jautājums 12: Tāds pretinieks jau ir/);
  assert.match(error.message, /Nekas nav saglabāts\.$/);
  const refused = answersOutcome({ refused: "disabled", proposalId: 4 });
  assert.equal(refused.proposalId, 4);
  assert.match(refused.message, new RegExp(ANSWER_TEXTS.disabled.slice(0, 20)));
  const stale = answersOutcome({ stale: { current: [view(8), view(9)] } });
  assert.deepEqual([stale.ok, stale.stale, stale.proposalId, stale.staleIds], [false, true, 8, [8, 9]]);
});

test("starting a run: started, running since HH:MM in Riga, busy, disabled", () => {
  assert.deepEqual(startOutcome({ runId: 5 }, "all"), { ok: true, message: OUTCOME_TEXTS.started, runId: 5 });
  assert.deepEqual(startOutcome({ runId: 5 }, "source"), { ok: true, message: OUTCOME_TEXTS.saving, runId: 5 });
  // 2026-06-01 07:05 UTC is 10:05 in Riga (summer time).
  const since = Date.UTC(2026, 5, 1, 7, 5);
  assert.equal(formatClock(since), "10:05");
  assert.deepEqual(startOutcome({ refused: "running", since }, "all", since + 60_000), { ok: false, message: "Ielāde jau notiek kopš 10:05." });
  assert.deepEqual(startOutcome({ refused: "running", since }, "all", since + 26 * 3_600_000), { ok: false, message: "Ielāde jau notiek kopš 01.06. 10:05." });
  assert.deepEqual(startOutcome({ refused: "busy" }, "all"), { ok: false, message: OUTCOME_TEXTS.busy });
  assert.deepEqual(startOutcome({ refused: "disabled" }, "source"), { ok: false, message: OUTCOME_TEXTS.disabled });
});
