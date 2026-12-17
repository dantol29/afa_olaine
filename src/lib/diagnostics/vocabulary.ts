import { PROPOSAL_KINDS, type ProposalKind } from "@/lib/sync/types";

// The words of the sync as they appear in app.db, for the "How to read" part of the manifest. A test keeps
// PROPOSAL_KIND_MEANINGS equal to the kinds of the code, so a new kind cannot be left unexplained.

export const PROPOSAL_KIND_MEANINGS: Readonly<Record<ProposalKind, string>> = {
  manual_differs: "a field was set by hand (admin) and the source says another value; applying takes the source's value",
  late_change: "the source changed an already filled value after the freshness window (48 h after the game start)",
  sources_disagree: "two connections give different values for one field of a shared game",
  protocol_changed: "the source's protocol differs from ours and ours was edited by hand (or is outside the window)",
  game_missing: "a game of ours is no longer in the source's list (proposed only after a full read of that list, see below)",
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
  same_time: "two games of ours at the same time (identical rows: can be answered \"one game\"; otherwise rejectable only)",
  logo_manual: "the source has a new logo for an opponent; the logo is set by hand",
  reread: "a protocol must be read again, asked by the admin or by «this is our entry» (rejectable only)",
};

export const VOCABULARY_MARKDOWN = `
Proposal kinds (sync_proposals.kind; status open / applied / rejected / outdated):
${PROPOSAL_KINDS.map((kind) => `  - ${kind}: ${PROPOSAL_KIND_MEANINGS[kind]}`).join("\n")}

Run statuses (sync_runs.status):
  - running: not finished (a row left running for over an hour is closed as error by the next run).
  - success: for a connection, everything was read and written; for a whole run, every connection succeeded.
  - partial: for a connection, it was read but not all of it (rows not understood, a page list or squad read in part, a game number repeated, our team not found, a write skipped because data changed, the connection turned off meanwhile). For a whole run: any mix other than all success or all error, so a run where one connection failed (error) and another succeeded is partial.
  - error: for a connection, the games list could not be read or writing failed (see error_text); for a whole run, every connection failed or the run itself failed.
Protocol pages do not change a connection's status by being unreadable: a protocol page that failed to load shows in sync_requests, one that loaded but was not understood leaves no mark in sync_runs.

error_text: Latvian wording with English or technical parts, several notes joined by "; ".
  - «lapa N nav nolasīta: <reason>» / «saraksts nav nolasīts: <reason>»: a games list page was not fetched. <reason> is «HTTP <status>» (for example HTTP 503), «novirzīšana: HTTP <status>» (redirect), «lapa par lielu» (page over the size limit), «taimauts» (timeout), «tīkla kļūda: <error name>» (network), «adrese ārpus avota» (address outside the source).
  - «lapa N: <word>» or the word alone, where the word is notHtml, layoutUnknown, emptyListUnconfirmed, badInput (the answer was not the page the parser knows), notThisPage … (another team's or season's page), «saraksts tukšs» (empty list, taken as a failed read).
  - «lapa N: K nenolasīti ieraksti (codes)» / «K nenolasīti ieraksti (codes)»: K things on the games list were not understood (data lost). In brackets the parser's codes, each once, at most five then "…": unknownResultMark (see below), unreadableScore, rowWithoutDate, rowWithoutClubs, unknownRow, unknownSeparator, morePages (an unexpected paging marker) and so on. No text of the page is stored. Runs recorded before the codes were added have the count only.
  - «lapa N: lapošana …», «lapas X no Y», «lapa N: vēl K lapas bez saitēm» (paging not as expected), «atkārtots numurs <n>» (repeated game number), «sastāvs nav nolasīts», «sastāvs nolasīts daļēji», «saraksts nolasīts daļēji» (squad / list read in part), «par daudz lapu: N», «nav derīgas saites» (no valid link).
  - «datubāze aizņemta» (BUSY_TEXT: another process held the database), «rakstīšanas kļūda» (WRITE_FAILED_TEXT: writing failed and was rolled back; the cause is only in the host's process log), «spēle izlaista: dati mainījās rakstīšanas laikā», «sastāvs izlaists: dati mainījās», «mūsu komanda sarakstā nav atrasta», «pieslēgums izslēgts darba laikā», «dati mainījās pēc pārbaudes: nekas nav saglabāts» (a save by hand found other data than the check showed), «pārtraukts: …» (the run was cut short or found unfinished).
  - Whole-run row: «kļūda: <message of the exception>» (raw, English) when the run itself failed.

Result mark (the parser code unknownResultMark): in the score cell of a games-list row, something that is neither a number nor a dash, nor one of the marks the sync knows (on LFF: «Pārcelts» = postponed, «tehn.» = technical); for Viola, an unexpected "Ended" value. The mark's text is not stored, only the code in error_text; the list is then not a full read.

Request log (sync_requests): purpose list / list_page / protocol / roster / viola_list / viola_game / other; outcome ok / http_error / network_error / too_large / redirect / refused; error_code timeout / network / outside_source (the address was outside the source's host and was never sent: outcome refused).
`.trim();
