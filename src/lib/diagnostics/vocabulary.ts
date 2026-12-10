import { PROPOSAL_KINDS, type ProposalKind } from "@/lib/sync/types";

// The words of the sync as they appear in app.db, for the "How to read" part of the manifest. A test keeps
// PROPOSAL_KIND_MEANINGS equal to the kinds of the code, so a new kind cannot be left unexplained.

export const PROPOSAL_KIND_MEANINGS: Readonly<Record<ProposalKind, string>> = {
  manual_differs: "a field was set by hand (admin) and the source says another value; applying takes the source's value",
  late_change: "the source changed an already filled value after the freshness window (48 h after the game start)",
  sources_disagree: "two connections give different values for one field of a shared game",
  protocol_changed: "the source's protocol differs from ours and ours was edited by hand (or is outside the window)",
  game_missing: "a game of ours is no longer in the source's list (proposed only after a full read)",
  unknown_opponent: "an opponent name that matches no opponent or alias: who is it?",
  looks_like_us: "an opponent name that looks like one of our own entries",
  id_conflict: "the name points at one record and the source's number at another",
  unknown_venue: "a venue text that matches no venue or alias",
  our_team_unknown: "which of our entries is the source's team?",
  unknown_person: "a player or staff person of a protocol that matches nobody known",
  side_unknown: "an event whose side (home / away) could not be told",
  roster_missing: "a player of our entry roster is no longer in the source's squad (rejectable only)",
  same_game: "an observed game may be an existing one: is it the same game?",
  no_time: "the source gives a game without a start time",
  no_venue: "the source gives a game without a venue",
  new_game_variant: "a new game with several possible readings: which one?",
  same_time: "two games of ours at the same time (rejectable only)",
  logo_manual: "the source has a new logo for an opponent; the logo is set by hand",
  reread: "protocols must be read again after the admin said «this is our entry» (rejectable only)",
};

export const VOCABULARY_MARKDOWN = `
Proposal kinds (sync_proposals.kind; status open / applied / rejected / outdated):
${PROPOSAL_KINDS.map((kind) => `  - ${kind}: ${PROPOSAL_KIND_MEANINGS[kind]}`).join("\n")}

Run statuses (sync_runs.status): running (not finished; a row left running for over an hour is closed as error); success (everything read and written); partial (finished, but something was skipped or not understood, for example a page row the parser did not know; no game is reported missing because of it); error (the page could not be read or the writing failed; see error_text). A whole-run row is success only if every connection is success, error only if all are.

Error texts of connection rows (sync_runs.error_text) are in Latvian and raw: «datubāze aizņemta» (BUSY_TEXT: another process held the database, retried later), «rakstīšanas kļūda» (WRITE_FAILED_TEXT: writing the plan failed and was rolled back; the cause is only in the host's process log), «spēle izlaista: dati mainījās rakstīšanas laikā» (a game changed between reading and writing, skipped), «sastāvs izlaists: dati mainījās», «mūsu komanda sarakstā nav atrasta», «pieslēgums izslēgts darba laikā», «lapa par lielu» (page over the size limit), «novirzīšana» (redirect), «pārtraukts: …» (the run was cut short or found unfinished).

Parser notes in error_text (an «unread» code and a short detail): unknownResultMark (a result mark that is not a score), unreadableScore, unknownRow / unknownSeparator / unknownEventClass / unknownLineupMark (markup the parser does not know), rowWithoutDate / rowWithoutClubs / rowWithoutOurClub, noTime / noVenue, noExternalId, duplicateExternalId, scoreGoalsMismatch, lineupEventsDisagree, protocolDateDiffers, morePages. They make the connection partial; they never remove games.

Request log (sync_requests): purpose list / list_page / protocol / roster / viola_list / viola_game / other; outcome ok / http_error / network_error / too_large / redirect / refused; error_code timeout / network / outside_source (the address was outside the source's host and was never sent: outcome refused).
`.trim();
