import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";

import { asc } from "drizzle-orm";

import * as schema from "@/db/schema";
import { answerOf, closeOutdated, markSeen, sweepConnection, toStoredProposal, upsertProposal } from "@/lib/sync/proposals/store";
import { wouldCreate } from "@/lib/sync/proposals/would-create";
import type { ProposalDraft } from "@/lib/sync/types";
import { withServiceWrite } from "@/lib/write/service-write";
import { insertDataset, type Dataset } from "../../../../test/dataset";
import { applySchema, db } from "../../../../test/db";

// Storing the sync's questions: refresh the open one, skip one rejected with the same content, otherwise create;
// canonical JSON; the sweep closes only what the whole read covered; the answer is read back from after_json.answer.

const T0 = Date.UTC(2026, 5, 1);
let data: Dataset;
let sourceId: number;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  [{ id: sourceId }] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", isEnabled: true, isScheduled: true, createdAt: T0 }).returning();
});

beforeEach(async () => {
  await db.delete(schema.syncProposals);
});

const draft = (over: Partial<ProposalDraft> = {}): ProposalDraft => ({
  sourceId, gameId: null, kind: "unknown_venue", subjectKey: "venue:lff|Lauks", message: "Kur tas ir?", before: null, after: { name: "Lauks", b: 1 }, ...over,
});
const upsert = (value: ProposalDraft, now = T0) => withServiceWrite((service, tx) => upsertProposal(service, tx, value, now), db);
const rows = () => db.select().from(schema.syncProposals).orderBy(asc(schema.syncProposals.id));

describe("upsertProposal", () => {
  test("creates, then refreshes the open one in place (values replaced, last seen moved)", async () => {
    assert.equal(await upsert(draft()), "created");
    assert.equal(await upsert(draft({ after: { b: 2, name: "Lauks" }, message: "Cits teksts" }), T0 + 5), "refreshed");
    const [row] = await rows();
    assert.deepEqual([row.afterJson, row.message, row.lastSeenAt, row.createdAt], ['{"b":2,"name":"Lauks"}', "Cits teksts", T0 + 5, T0]);
    assert.equal((await rows()).length, 1);
  });

  test("JSON is canonical: the same content in another key order is the same text", async () => {
    await upsert(draft({ after: { name: "Lauks", b: 1 } }));
    const first = (await rows())[0].afterJson;
    await upsert(draft({ after: { b: 1, name: "Lauks" } }));
    assert.equal((await rows())[0].afterJson, first);
  });

  test("a rejected one with the same content is not asked again; other content is", async () => {
    await upsert(draft());
    await db.update(schema.syncProposals).set({ status: "rejected" });
    assert.equal(await upsert(draft({ after: { b: 1, name: "Lauks" } })), "skippedRejected");
    assert.equal(await upsert(draft({ after: { name: "Lauks", b: 3 } })), "created");
  });

  test("a draft without a key is refused", async () => {
    await assert.rejects(upsert(draft({ subjectKey: "" })), /without a key/);
  });
});

describe("seen, close and the sweep", () => {
  test("seen moves last_seen_at only; close makes the open one outdated", async () => {
    await upsert(draft());
    const ref = { sourceId, subjectKey: "venue:lff|Lauks", kind: "unknown_venue" as const };
    await withServiceWrite((service) => markSeen(service, [ref], T0 + 9), db);
    assert.equal((await rows())[0].lastSeenAt, T0 + 9);
    assert.equal(await withServiceWrite((service) => closeOutdated(service, [ref], T0 + 10), db), 1);
    assert.deepEqual([(await rows())[0].status, (await rows())[0].resolvedAt], ["outdated", T0 + 10]);
  });

  test("the sweep closes unconfirmed questions of the scopes read whole, and nothing else", async () => {
    const [rosterRow] = await db.select().from(schema.entryRosters).orderBy(asc(schema.entryRosters.id)).limit(1);
    await upsert(draft());
    await upsert(draft({ kind: "unknown_person", subjectKey: "who:game:7|event|main|home|abc|0" }));
    await upsert(draft({ kind: "manual_differs", subjectKey: `entryroster:${rosterRow.id}|position` }));
    await upsert(draft({ kind: "unknown_opponent", subjectKey: "opponent:football|lff|Jauns" }), T0 + 100);
    const started = T0 + 50;
    const sweep = (scopes: Parameters<typeof sweepConnection>[3]) => withServiceWrite((service, tx) => sweepConnection(service, tx, sourceId, scopes, started, T0 + 200), db);
    assert.equal(await sweep([{ kind: "protocol", gameId: 8 }]), 0, "another game's protocol");
    assert.equal(await sweep([{ kind: "roster", entryId: rosterRow.entryId }]), 1);
    assert.equal(await sweep([{ kind: "list" }]), 1, "the venue question; the opponent one was confirmed in this run");
    const statuses = Object.fromEntries((await rows()).map((row) => [row.subjectKey, row.status]));
    assert.deepEqual(statuses, {
      "venue:lff|Lauks": "outdated", "who:game:7|event|main|home|abc|0": "open",
      [`entryroster:${rosterRow.id}|position`]: "outdated", "opponent:football|lff|Jauns": "open",
    });
  });
});

describe("the answer of an applied question", () => {
  test("is read from after_json.answer", async () => {
    await upsert(draft({ kind: "unknown_person", subjectKey: "who:game:7|event|main|home|abc|0", after: { content: {}, answer: { personId: 12, side: "away" } } }));
    const stored = toStoredProposal((await rows())[0]);
    assert.deepEqual([stored.answerPersonId, stored.answerSide], [12, "away"]);
    assert.deepEqual(answerOf({ content: {} }), { personId: null, side: null });
    assert.deepEqual(answerOf(null), { personId: null, side: null });
  });
});

describe("a question asked by accepting a protocol, rejected before a load asked it in full", () => {
  const content = { rowKind: "lineup", role: "main", side: "home", name: "Toms Nezināmais", number: 9 };
  const question = (after: Record<string, unknown>) => draft({ kind: "unknown_person", subjectKey: "who:game:1|lineup|main|home|x|0", after });
  const full = { content, deferred: null, candidates: [{ id: 3, name: "Toms Nezināmais" }], pending: [] };

  test("stays rejected for the same row, whoever looks like the person now; another row is asked", async () => {
    await upsert(question({ content, deferred: null, candidates: [], pending: [], brief: true }));
    await db.update(schema.syncProposals).set({ status: "rejected" });
    assert.equal(await upsert(question(full)), "skippedRejected");
    const stored = (await rows()).map(toStoredProposal);
    assert.equal(wouldCreate(question(full), stored), false);
    assert.equal(await upsert(question({ ...full, content: { ...content, number: 10 } })), "created");
  });
});
