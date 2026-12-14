// What the «Piemērot» window of a card says before anything is written: was → becomes (or what the source gives), the
// answer chosen, and what follows. Pure; the follow-ups are checked against sync/proposals/answer.ts.
import type { ChangeLine } from "@/components/admin/confirm-dialog";
import { APPLY_EFFECTS } from "@/lib/admin-site-effects";
import type { Option, ProposalCard } from "@/lib/admin-sync/cards";
import type { AnswerDraft } from "@/lib/admin-sync/drafts";
import { NO_CHANGES_TEXT, type ProtocolDiff, protocolWaitingText } from "@/lib/admin-sync/protocol-diff";

type Names = { opponents: Record<number, Option[]>; entries: Record<number, Option[]>; venues: Option[]; players?: Option[] };

const nameOf = (lists: readonly Option[][], id: number) => lists.flat().find((option) => option.id === id)?.name ?? `№ ${id}`;

/** The answer in words; null for a card applied without a choice. */
export function answerText(card: ProposalCard, draft: AnswerDraft | null, names: Names): string | null {
  const { input } = card;
  if (draft === null) return null;
  const candidate = (id: number) => (input.type === "person" ? input.candidates.find((person) => person.id === id)?.name : undefined) ?? `№ ${id}`;
  switch (draft.kind) {
    case "player":
      return (input.type === "person" && input.candidates.some((person) => person.id === draft.playerId))
        ? candidate(draft.playerId) : nameOf([names.players ?? []], draft.playerId);
    case "staff": return candidate(draft.staffId);
    case "newPlayer": return `jauns spēlētājs: ${draft.name} (${draft.birthdate || "bez datuma"})`;
    case "newStaff": return `jauns cilvēks: ${draft.name}`;
    case "side": {
      const side = draft.side === "home" ? "mājinieki" : "viesi";
      const players = input.type === "side" && draft.side !== null ? input[draft.side] : null;
      return draft.playerId === null ? side : `${side}, ${nameOf([players ?? []], draft.playerId)}`;
    }
    case "opponent": return `esošs pretinieks: ${nameOf(Object.values(names.opponents), draft.opponentId)}`;
    case "newOpponent": return "jauns pretinieks";
    case "entry": return `mūsu pieteikums: ${nameOf(Object.values(names.entries), draft.entryId)}`;
    case "venue": return `esoša vieta: ${nameOf([names.venues], draft.venueId)}`;
    case "newVenue": return "jauna vieta";
    case "team": return `mūsu komanda: ${(input.type === "team" && input.teams.find((team) => team.externalId === draft.externalId)?.name) || draft.externalId}`;
    case "sameGame": return `jā, tā ir spēle ${(input.type === "sameGame" && input.candidates.find((game) => game.gameId === draft.gameId)?.label) || `№ ${draft.gameId}`}`;
    case "newGame": {
      if (draft.time !== undefined) {
        const venue = draft.venueId === undefined ? "" : `, vieta: ${nameOf([names.venues], draft.venueId)}`;
        return `jauna spēle plkst. ${draft.time}${venue}`;
      }
      if (draft.venueId !== undefined) return `jauna spēle, vieta: ${nameOf([names.venues], draft.venueId)}`;
      const variant = input.type === "variant" ? input.variants.find((candidateVariant) => candidateVariant.sourceId === draft.sourceId) : undefined;
      return variant ? `jauna spēle: ${variant.text}` : "tā ir cita spēle: izveidot jaunu";
    }
    case "cancelGame": return "atcelt spēli";
    case "unlinkGame": return input.type === "missing" ? `atsaistīt avotu «${input.connection}» no spēles` : "atsaistīt šo avotu no spēles";
  }
}

/** The protocol a card shows: the member picked, the first until then. */
export function protocolMember(card: ProposalCard, pick: number | null) {
  return card.protocol?.members.find((member) => member.proposalId === pick) ?? card.protocol?.members[0];
}

/** The same list of differences as on the card. */
function protocolChangeLines(diff: ProtocolDiff): ChangeLine[] {
  const waiting = protocolWaitingText(diff);
  return [
    ...(diff.changes.length === 0 ? [{ label: "Protokols", before: "", after: NO_CHANGES_TEXT }]
      : diff.changes.map(({ label, was, becomes }) => ({ label, before: was ?? "—", after: becomes ?? "—" }))),
    ...(waiting === null ? [] : [{ label: "Neatpazītie", before: "", after: waiting }]),
  ];
}

/** `pick`: the member of a disagreement chosen, for the protocol whose differences are listed. */
export function applyChanges(
  card: ProposalCard, draft: AnswerDraft | null, picked: string | null, names: Names, pick: number | null = null,
): ChangeLine[] {
  const protocol = protocolMember(card, pick);
  if (protocol) return protocolChangeLines(protocol.diff);
  const lines: ChangeLine[] = [];
  const becomes = picked ?? card.becomes;
  if (becomes !== null || card.was !== null) {
    lines.push({
      label: card.was === null ? "Avotā" : "Vērtība",
      before: card.was ?? "",
      after: becomes ?? "—",
    });
  }
  const answer = answerText(card, draft, names);
  if (answer !== null) lines.push({ label: "Atbilde", before: "", after: answer });
  return lines;
}

export function applyEffects(card: ProposalCard, draft: AnswerDraft | null): string[] {
  // The card's key ends with what it is about; "…|protocol" is the whole protocol, whatever the kind of difference.
  if (draft === null && card.key.endsWith("|protocol")) return [APPLY_EFFECTS.protocol];
  const effect = draft ? APPLY_EFFECTS.answers[draft.kind] : APPLY_EFFECTS.kinds[card.kind];
  return effect ? [effect] : [];
}
