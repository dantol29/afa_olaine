import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { load } from "cheerio";
import { desc, eq } from "drizzle-orm";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import AdminJournalPage from "@/app/admin/(protected)/zurnals/page";
import { RecordHistory } from "@/components/admin/record-history";
import * as schema from "@/db/schema";
import { saveAsAdmin } from "@/lib/admin-content-write";
import { loadGameList, parseGameListFilters } from "@/lib/admin-games-data";
import { loadAdminNames } from "@/lib/admin-journal";
import { whoOf } from "@/lib/admin-journal-format";
import { lastSetterOf, loadRecordHistory } from "@/lib/admin-record-history";
import { applyProposal, rejectProposal } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { startSyncRun } from "@/lib/sync/run/start";
import { readKnownGame } from "@/lib/sync/snapshot";
import { CLICK_TABLES, withWrite } from "@/lib/write/audit-write";
import { readLastAuditId } from "@/lib/write/write-basis";

import { insertAdminUser, signInAs } from "../../../test/admin-session";
import { type Dataset, insertDataset } from "../../../test/dataset";
import { applySchema, db } from "../../../test/db";

// Who changed what: every admin row names its person, the sync's rows only when a person answered, and a person's click
// on a sync table is journaled without counting as an edit of any club record. All names are invented.

const afterCommit = () => {};
const AT = Date.UTC(2026, 0, 1);

let data: Dataset;
let sourceId: number;
let first: number;
let second: number;

before(async () => {
  await applySchema();
  const signedIn = await signInAs({ displayName: "Pirmā Persona" });
  first = signedIn.id;
  second = (await insertAdminUser({ displayName: "Otrā Persona" })).id;
  data = await insertDataset(db);
  const [source] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", isEnabled: true, createdAt: AT }).returning();
  sourceId = source.id;
});

const admin = (userId: number) => ({ actor: "admin", userId, afterCommit }) as const;
const sync = (userId: number | null) => ({ actor: "sync", sourceId, userId, afterCommit }) as const;
const lastRows = async (count: number) => (await db.select().from(schema.auditLog).orderBy(desc(schema.auditLog.id)).limit(count)).reverse();
const rowCount = () => db.$count(schema.auditLog);
const who = async (count: number) => (await lastRows(count)).map((row) => [row.actor, row.actorSourceId, row.actorUserId]);

/** Never called: the compiler is the check. A write that forgets the person does not build. */
export async function writesWithoutThePerson() {
  // @ts-expect-error an admin write needs the person
  await withWrite({ actor: "admin", afterCommit }, async () => {});
  // @ts-expect-error the save of an admin action needs the person
  await saveAsAdmin([], { afterCommit }, async () => {});
  // @ts-expect-error a sync write says whether a person is behind it
  await withWrite({ actor: "sync", sourceId: 1, afterCommit }, async () => {});
  // @ts-expect-error an answer to the sync needs the person
  await applyProposal({ proposalId: 1, version: "" }, { afterCommit });
  // @ts-expect-error a run says who started it (null: the schedule)
  await startSyncRun({ kind: "all" }, undefined as never, undefined as never);
}

describe("the person of a journal row", () => {
  test("the admin's rows carry them, a switched actor keeps them, the background and the system have none", async () => {
    await withWrite(admin(first), async (writer) => {
      await writer.insert(schema.venues, { name: "Kas A", createdAt: AT });
      const answering = writer.as({ actor: "sync", sourceId });
      await answering.insert(schema.venues, { name: "Kas B", createdAt: AT });
      await answering.as({ actor: "admin" }).insert(schema.venues, { name: "Kas C", createdAt: AT });
    });
    assert.deepEqual(await who(3), [["admin", null, first], ["sync", sourceId, first], ["admin", null, first]]);
    await withWrite(sync(null), (writer) => writer.insert(schema.venues, { name: "Kas D", createdAt: AT }));
    await withWrite({ actor: "system", afterCommit }, (writer) => writer.insert(schema.venues, { name: "Kas E", createdAt: AT }));
    assert.deepEqual(await who(2), [["sync", sourceId, null], ["system", null, null]]);
  });

  test("a writer without a person cannot write as the admin", async () => {
    for (const context of [sync(null), { actor: "system", afterCommit } as const]) {
      await assert.rejects(withWrite(context, async (writer) => writer.as({ actor: "admin" })), /needs the person/);
    }
  });

  test("a click is journaled only for the admin and only on the three sync tables", async () => {
    const before = await rowCount();
    const click = (writer: Parameters<Parameters<typeof withWrite>[1]>[0], table: unknown) =>
      writer.recordClick(table as (typeof CLICK_TABLES)[number], { id: 1 }, "update", null, { status: "open" });
    for (const table of [schema.syncRequests, schema.adminUsers, schema.games]) {
      await assert.rejects(withWrite(admin(first), (writer) => click(writer, table)), /no click rows/);
    }
    for (const context of [sync(first), sync(null), { actor: "system", afterCommit } as const]) {
      await assert.rejects(withWrite(context, (writer) => click(writer, schema.syncRuns)), /Only a person's click/);
    }
    assert.equal(await rowCount(), before);
  });
});

describe("clicks are not edits of club data", () => {
  test("a proposal's, a run's and a returned game's clicks change no history and no «set by hand» rule", async () => {
    const gameId = data.games.homeWin;
    const [game] = await db.select().from(schema.games).where(eq(schema.games.id, gameId));
    const [proposal] = await db.insert(schema.syncProposals).values({
      sourceId, gameId, kind: "manual_differs", subjectKey: `game:${gameId}|status`, message: "Cits stāvoklis",
      status: "open", lastSeenAt: AT, createdAt: AT,
    }).returning();
    const facts = async () => ({
      edited: (await loadGameList(parseGameListFilters({ visi: "1" }))).rows.find((row) => row.id === gameId)?.isEditedByAdmin,
      history: await loadRecordHistory(schema.games, gameId),
      setter: await lastSetterOf(schema.games, gameId, "status"),
      basis: await readLastAuditId(db, schema.games, { id: gameId }),
      known: await readKnownGame(db, game),
    });
    const before = await facts();
    assert.equal(before.edited, false);
    await withWrite(admin(first), async (writer) => {
      // The numbers of the clicked rows are the game's on purpose: only the table tells them apart.
      await writer.recordClick(schema.syncProposals, { id: proposal.id }, "update", { status: "open" }, { status: "rejected" });
      await writer.recordClick(schema.syncRuns, { id: gameId }, "create", null, { status: "running", started_at: AT });
      await writer.recordClick(schema.syncIgnoredGames, { id: gameId }, "delete", { label: "Dzēstā" }, null);
    });
    assert.deepEqual(await facts(), before);
  });
});

async function render(node: Promise<ReactNode>) {
  return load(renderToStaticMarkup(createElement("div", null, await node)));
}
/** Who of each entry, top first; the second line follows after " | ". A history is a table, the journal a feed. */
function whoCells($: ReturnType<typeof load>) {
  return $("tbody tr, li").map((_, row) => {
    const cell = $(row).is("li") ? $(row).children("div").first() : $(row).children("td").eq(1);
    const note = cell.children("span").text();
    return note ? `${cell.text().slice(0, -note.length)} | ${note}` : cell.text();
  }).get();
}

describe("«Kas» in the journal and in a record's history", () => {
  test("names the two people, their answers, the background and the system; a switched-off account says so", async () => {
    const { id } = await withWrite(admin(first), (writer) => writer.insert(schema.venues, { name: "Vēstures halle", createdAt: AT }));
    await withWrite(admin(second), (writer) => writer.update(schema.venues, { id }, { address: "Ielas 1" }));
    await withWrite(sync(second), (writer) => writer.update(schema.venues, { id }, { address: "Ielas 2" }));
    await withWrite(sync(null), (writer) => writer.update(schema.venues, { id }, { address: "Ielas 3" }));
    await withWrite({ actor: "system", afterCommit }, (writer) => writer.update(schema.venues, { id }, { address: "Ielas 4" }));
    await db.update(schema.adminUsers).set({ isActive: false }).where(eq(schema.adminUsers.id, second));

    const connection = "LFF · AFA Olaine";
    const expected = [
      "sistēma",
      `fons | ${connection}`,
      `Otrā Persona (konts atslēgts) | atbilde ielādei · ${connection}`,
      "Otrā Persona (konts atslēgts)",
      "Pirmā Persona",
    ];
    const history = await render(RecordHistory({ rows: await loadRecordHistory(schema.venues, id), card: { table: "venues", key: String(id) } }));
    assert.deepEqual(whoCells(history), expected);
    const journal = await render(AdminJournalPage({ searchParams: Promise.resolve({ tabula: "venues", ieraksts: String(id) }) }));
    assert.deepEqual(whoCells(journal), expected);
  });

  test("a click shows its person beside what was clicked", async () => {
    const [proposal] = await db.insert(schema.syncProposals).values({
      sourceId, kind: "unknown_venue", subjectKey: "venue:kas", message: "Vieta nav zināma", status: "open", lastSeenAt: AT, createdAt: AT,
    }).returning();
    assert.ok("ok" in await rejectProposal({ proposalId: proposal.id, version: proposalVersion(proposal) }, { userId: second, afterCommit }));
    const journal = await render(AdminJournalPage({ searchParams: Promise.resolve({ tabula: "sync_proposals", ieraksts: String(proposal.id) }) }));
    assert.deepEqual(whoCells(journal), ["Otrā Persona (konts atslēgts)"]);
    const row = journal("li").text();
    for (const words of [`Ieteikums № ${proposal.id}`, "Vieta nav zināma", "noraidīts"]) assert.ok(row.includes(words), `${words} in: ${row}`);
  });

  test("only the name and the state of an account are read for it", async () => {
    const names = await loadAdminNames();
    assert.deepEqual(Object.keys(names.get(first)!).sort(), ["displayName", "isActive"]);
    assert.deepEqual(whoOf({ actor: "admin", userId: first }, names, null), { name: "Pirmā Persona", note: null });
  });

  test("no name or login is copied into the journal", async () => {
    const rows = await db.select().from(schema.auditLog).where(eq(schema.auditLog.actor, "admin"));
    assert.ok(rows.length > 0);
    assert.doesNotMatch(JSON.stringify(rows.map((row) => [row.beforeJson, row.afterJson])), /Persona|test-user/);
  });
});
