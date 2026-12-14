import type { HelpKey } from "@/lib/admin-help-texts";
import type { ProposalKind } from "@/lib/sync/types";

/** The «?» of a card or a question row says what its kind of question or suggestion means. */
export const KIND_HELP: Record<ProposalKind, HelpKey> = {
  manual_differs: "suggestion.manualDiffers", late_change: "suggestion.lateChange", sources_disagree: "suggestion.sourcesDisagree",
  protocol_changed: "suggestion.protocol", game_missing: "suggestion.gameMissing", logo_manual: "suggestion.logo",
  unknown_opponent: "question.opponent", looks_like_us: "question.opponent", id_conflict: "question.idConflict",
  unknown_venue: "question.venue", our_team_unknown: "question.ourTeam", unknown_person: "question.person", side_unknown: "question.side",
  same_game: "question.sameGame", no_time: "question.newGameData", no_venue: "question.newGameData", new_game_variant: "question.newGameData",
  roster_missing: "question.rejectOnly", reread: "question.rejectOnly", same_time: "question.rejectOnly",
};
