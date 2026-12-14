// The version of a stored proposal: a fingerprint of what the admin saw ("was" and "becomes", the kind, the key and
// the state). "Apply" and "reject" carry the version shown on the screen and are refused when it no longer matches, so
// a newer "becomes" from the source, a second tab or the other button never act on something the admin did not see.
// `last_seen_at` (moved by every run that confirms the proposal) and `message` (wording only) are left out on purpose.
// Pure.
import { versionOf } from "@/lib/preview/version";

export type VersionedProposal = {
  id: number; kind: string; subjectKey: string; beforeJson: string | null; afterJson: string | null; status: string;
};

/** The stored JSON columns are canonical already (proposals/store.ts), so the text itself is hashed. */
export function proposalVersion(row: VersionedProposal): string {
  return versionOf([row.id, row.kind, row.subjectKey, row.beforeJson, row.afterJson, row.status]);
}
