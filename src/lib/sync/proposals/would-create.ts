// Whether storing a draft would create a new proposal: the rule of the store (store.ts `upsertProposal`) on proposals
// already read, so the check of a source can say what it would ask without writing. Pure.
import { canonicalJson } from "@/lib/sync/keys";
import { questionRow } from "@/lib/sync/solve/protocol";
import type { ProposalDraft, ProposalKind, StoredProposal } from "@/lib/sync/types";

/**
 * What a rejection is about. A disagreement's "after" also lists the other connections' values (the choices); the
 * admin rejected this connection's own value, so only that decides whether it is asked again.
 */
export function rejectionKey(kind: ProposalKind, afterJson: string | null): string | null {
  if (kind !== "sources_disagree" || afterJson === null) return afterJson;
  const { value } = JSON.parse(afterJson) as { value?: unknown };
  return value === null || value === undefined ? null : canonicalJson(value);
}

const QUESTION_KINDS = new Set<ProposalKind>(["unknown_person", "side_unknown"]);

/**
 * Whether a draft asks what the admin rejected. A question asked by accepting a protocol is stored without its
 * candidates (`brief`): rejected in that shape, it stands for its row, whoever looks like the person later.
 */
export function isRejectedAs(kind: ProposalKind, rejectedAfterJson: string | null, draftAfterJson: string | null): boolean {
  if (QUESTION_KINDS.has(kind) && rejectedAfterJson !== null && draftAfterJson !== null) {
    const rejected = JSON.parse(rejectedAfterJson) as { brief?: boolean };
    if (rejected.brief) return questionRow(rejected) === questionRow(JSON.parse(draftAfterJson));
  }
  return rejectionKey(kind, rejectedAfterJson) === rejectionKey(kind, draftAfterJson);
}

const jsonOf = (value: unknown) => (value === null || value === undefined ? null : canonicalJson(value));

/** `stored`: the open and rejected proposals of the draft's connection. A question about a game not yet created is new. */
export function wouldCreate(draft: ProposalDraft, stored: readonly StoredProposal[]): boolean {
  if (draft.newGameKey) return true;
  const same = stored.filter((proposal) =>
    proposal.sourceId === draft.sourceId && proposal.kind === draft.kind && proposal.subjectKey === draft.subjectKey);
  if (same.some((proposal) => proposal.status === "open")) return false;
  const asked = jsonOf(draft.after);
  return !same.some((proposal) => proposal.status === "rejected" && isRejectedAs(draft.kind, jsonOf(proposal.after), asked));
}
