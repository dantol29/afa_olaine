import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { syncProposals } from "@/db/schema";
import { refersTo } from "@/lib/admin-merge/proposal-references";
import { canonicalJson } from "@/lib/sync/keys";
import type { ProposalKind } from "@/lib/sync/types";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// Open proposals that carry a whole protocol (a changed protocol from the source, a disagreement of two connections
// about it, a manual protocol that differs) name players in their rows, in the rows kept for questions and in the
// candidates of those questions. After a player merge they name the player merged away: "apply" would write a
// protocol pointing at a missing player. The merge points them at the player that stays instead of closing them: the
// question about the protocol still stands, only the number of the person changed. Two line-up rows of the same
// person (both A and B played in that version) would break the line-up's unique key: the second is dropped. Status
// and every other field stay. Service rows: written through `writer.service`, in the merge's transaction.

const PROTOCOL_KINDS: readonly ProposalKind[] = ["protocol_changed", "sources_disagree", "manual_differs", "late_change"];
const PROTOCOL_FIELD_KEY = /^game:\d+\|protocol$/;

type Json = Record<string, unknown>;
type Change = { from: number; to: number };

const asObject = (value: unknown): Json | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null);
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const swap = (value: unknown, change: Change) => (value === change.from ? change.to : value);

function rewriteEvent(event: unknown, change: Change): unknown {
  const row = asObject(event);
  return row ? { ...row, playerId: swap(row.playerId, change), secondPlayerId: swap(row.secondPlayerId, change) } : event;
}

/** `ProtocolRows`: events and line-ups; a second line-up row of the same player is dropped. */
function rewriteRows(value: unknown, change: Change): unknown {
  const rows = asObject(value);
  if (!rows) return value;
  const seen = new Set<unknown>();
  const lineups = asList(rows.lineups).map((lineup) => {
    const row = asObject(lineup);
    return row ? { ...row, playerId: swap(row.playerId, change) } : lineup;
  }).filter((lineup) => {
    const playerId = asObject(lineup)?.playerId;
    if (playerId === undefined || playerId === null) return true;
    if (seen.has(playerId)) return false;
    seen.add(playerId);
    return true;
  });
  return { ...rows, events: asList(rows.events).map((event) => rewriteEvent(event, change)), lineups };
}

/** `DeferredRow` (one or a list): only an event row may name its people. */
function rewriteDeferred(value: unknown, change: Change): unknown {
  const one = (deferred: unknown) => {
    const item = asObject(deferred);
    return item?.rowKind === "event" ? { ...item, row: rewriteEvent(item.row, change) } : deferred;
  };
  return Array.isArray(value) ? value.map(one) : one(value);
}

/** `ProtocolQuestion[]`: the deferred row and the player candidates (a candidate named twice is listed once). */
function rewriteQuestions(value: unknown, change: Change): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((question) => {
    const item = asObject(question);
    if (!item) return question;
    const isStaff = asObject(item.occurrence)?.rowKind === "staff";
    const seen = new Set<unknown>();
    const candidates = isStaff ? item.candidates : asList(item.candidates).map((candidate) => {
      const row = asObject(candidate);
      return row ? { ...row, id: swap(row.id, change) } : candidate;
    }).filter((candidate) => {
      const id = asObject(candidate)?.id;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    return { ...item, candidates, ...(item.deferred === undefined ? {} : { deferred: rewriteDeferred(item.deferred, change) }) };
  });
}

/** `{ rows, deferred, questions }`: one connection's protocol as a value. */
function rewriteProtocolValue(value: unknown, change: Change): unknown {
  const item = asObject(value);
  if (!item) return value;
  return {
    ...item,
    ...("rows" in item ? { rows: rewriteRows(item.rows, change) } : {}),
    ...("deferred" in item ? { deferred: rewriteDeferred(item.deferred, change) } : {}),
    ...("questions" in item ? { questions: rewriteQuestions(item.questions, change) } : {}),
  };
}

function rewriteContent(kind: ProposalKind, before: unknown, after: unknown, change: Change): { before: unknown; after: unknown } {
  const was = asObject(before);
  const newBefore = was ? { ...was, rows: rewriteRows(was.rows, change) } : before;
  if (kind !== "sources_disagree") return { before: newBefore, after: rewriteProtocolValue(after, change) };
  const became = asObject(after);
  if (!became) return { before: newBefore, after };
  return {
    before: newBefore,
    after: {
      ...became,
      value: rewriteProtocolValue(became.value, change),
      values: asList(became.values).map((entry) => {
        const item = asObject(entry);
        return item ? { ...item, value: rewriteProtocolValue(item.value, change) } : entry;
      }),
    },
  };
}

const parse = (text: string | null): unknown => (text === null ? null : JSON.parse(text));

type ProtocolProposal = { id: number; kind: ProposalKind; subjectKey: string; before: unknown; after: unknown };

/** Open protocol proposals naming player `playerId`. Reads only: the merge's plan counts them. */
export async function openProtocolProposalsNaming(executor: Executor, playerId: number): Promise<ProtocolProposal[]> {
  const open = await executor.select().from(syncProposals)
    .where(and(eq(syncProposals.status, "open"), inArray(syncProposals.kind, [...PROTOCOL_KINDS])));
  return open.flatMap((row) => {
    const proposal = { id: row.id, kind: row.kind as ProposalKind, subjectKey: row.subjectKey, before: parse(row.beforeJson), after: parse(row.afterJson) };
    const aboutProtocol = proposal.kind === "protocol_changed" || PROTOCOL_FIELD_KEY.test(proposal.subjectKey);
    return aboutProtocol && refersTo(proposal, { table: "players", id: playerId }) ? [proposal] : [];
  });
}

/** Points the open protocol proposals naming player `from` at player `to`; returns how many changed. */
export async function rewriteProtocolProposals(writer: AuditWriter, change: Change): Promise<number> {
  const proposals = await openProtocolProposalsNaming(writer.tx, change.from);
  for (const proposal of proposals) {
    const { before, after } = rewriteContent(proposal.kind, proposal.before, proposal.after, change);
    if (refersTo({ ...proposal, before, after }, { table: "players", id: change.from })) {
      throw new Error(`Proposal ${proposal.id} still names player ${change.from} after the merge's rewrite: an unknown shape.`);
    }
    await writer.service.update(syncProposals)
      .set({ beforeJson: before === null ? null : canonicalJson(before), afterJson: after === null ? null : canonicalJson(after) })
      .where(eq(syncProposals.id, proposal.id));
  }
  return proposals.length;
}
