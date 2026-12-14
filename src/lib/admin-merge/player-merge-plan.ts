// "Apvienot spēlētājus": the plan of merging player B (a duplicate) into player A (the card the admin opened), built
// from rows read in one snapshot. Pure and free of server-only imports: the server builds the plan (and rebuilds it
// inside the save to compare versions), the form uses the same note rule to preview the note.
//
// What the plan holds:
// - both cards side by side and the card fields that differ (A's value stays unless the admin picks B's);
// - how many rows of each table move from B to A;
// - the unique conflicts (A and B in one team for a season, in one entry, in one game's lineup, both "also staff"),
//   each with the two rows to choose from;
// - warnings: signs that A and B are two people (namesakes are never merged by name alone). Never a block, but the admin must tick "Tas ir
//   viens cilvēks" to save;
// - a version of every row the merge reads. The admin's choices are not part of it: they come with the save and are
//   checked against the plan rebuilt there.
import type { gameEvents, gameLineups, entryRosters, playerAliases, players, staff, teamRosters } from "@/db/schema";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { foldForSearch } from "@/lib/admin-suggestions";
import { STATUS_LABELS } from "@/lib/club-labels";
import { nameKey } from "@/lib/player-import";
import { APPROXIMATE_DATE_NOTE, hasApproximateDate, noteWithApproximateDate } from "@/lib/preview/person-match";
import { versionOf } from "@/lib/preview/version";

export type PlayerRow = typeof players.$inferSelect;
type TeamRosterRow = typeof teamRosters.$inferSelect;
type EntryRosterRow = typeof entryRosters.$inferSelect;
type LineupRow = typeof gameLineups.$inferSelect;
type EventRow = Pick<typeof gameEvents.$inferSelect, "id" | "gameId" | "playerId" | "secondPlayerId">;
type StaffRow = Pick<typeof staff.$inferSelect, "id" | "name" | "playerId">;
type AliasRow = typeof playerAliases.$inferSelect;

/** Rows of A and B the plan is built from; `label`s are for the screen only and stay out of the version. */
export type PlayerMergeRows = {
  kept: PlayerRow;
  merged: PlayerRow;
  photoUrls: Readonly<Record<number, string>>;
  /** Of B, and of A where A has a row under the same unique key. */
  teamRosters: (TeamRosterRow & { label: string })[];
  entryRosters: (EntryRosterRow & { label: string })[];
  lineups: (LineupRow & { label: string })[];
  /** Events naming B as either player. */
  events: EventRow[];
  /** Staff rows linked to A or B. */
  staff: StaffRow[];
  /** Variants of A and of B. */
  aliases: AliasRow[];
  /** Applied "who is it?" answers naming B: they will name A. */
  answers: number;
  /** Open sync questions about each entry roster row of a conflict (closed when that row is deleted). */
  entryRowProposals: Readonly<Record<number, number>>;
  /** Open protocol proposals naming B (a changed protocol, a disagreement): rewritten to name A. */
  protocolProposals: number;
};

export type Side = "a" | "b";

export const CARD_FIELDS = ["name", "birthdate", "nationality", "photoId", "number", "position", "status", "isVisible"] as const;
export type CardField = (typeof CARD_FIELDS)[number];

export const CARD_FIELD_LABELS: Record<CardField, string> = {
  name: "Vārds, uzvārds", birthdate: "Dzimšanas datums", nationality: "Pilsonība", photoId: "Foto", number: "Numurs",
  position: "Pozīcija", status: "Statuss", isVisible: "Rādīt mājaslapā",
};

/** The admin note that stays: A's with B's appended (the default), or one of the two. */
export const NOTE_CHOICES = ["both", "a", "b"] as const;
export type NoteChoice = (typeof NOTE_CHOICES)[number];

export type ConflictTable = "team_rosters" | "entry_rosters" | "game_lineups" | "staff";

export type PlayerMergeConflict = {
  /** Stable while the rows stay: `<table>:<what both rows share>`. */
  key: string;
  table: ConflictTable;
  label: string;
  a: { rowId: number; text: string };
  b: { rowId: number; text: string };
  /** Open sync questions about each row; those of the deleted row are closed. Entry rosters only. */
  proposals?: { a: number; b: number };
};

export type PlayerMergeChoices = {
  fields: Partial<Record<CardField, Side>>;
  note: NoteChoice;
  /** Conflict key → the side whose row stays. */
  conflicts: Readonly<Record<string, Side>>;
  /** "Tas ir viens cilvēks". */
  confirmed: boolean;
};

export type CardView = {
  id: number; name: string; birthdate: string; adminNote: string | null; approximateDate: boolean; photoUrl: string | null;
  values: Record<CardField, string>;
};

export type PlayerMergePlan = {
  kept: CardView;
  merged: CardView;
  /** Card fields whose values differ. */
  fields: CardField[];
  moves: { table: string; label: string; count: number }[];
  conflicts: PlayerMergeConflict[];
  /** Signs of two people; saving needs the tick. */
  warnings: string[];
  answers: number;
  protocolProposals: number;
  /** The side each card field takes unless the admin picks the other. */
  defaults: Record<CardField, Side>;
  version: string;
};

const NONE = "—";

const yesNo = (value: boolean | null) => (value === null ? NONE : value ? "jā" : "nē");

function displayValue(player: PlayerRow, field: CardField, photoUrls: PlayerMergeRows["photoUrls"]): string {
  const value = player[field];
  if (field === "photoId") return value === null ? NONE : photoUrls[value as number] ?? `#${value}`;
  if (field === "isVisible") return yesNo(value as boolean);
  if (field === "status") return STATUS_LABELS[value as PlayerRow["status"]];
  if (field === "birthdate") return formatIsoBirthdate(value as string);
  return value === null || value === "" ? NONE : String(value);
}

function cardView(player: PlayerRow, photoUrls: PlayerMergeRows["photoUrls"]): CardView {
  return {
    id: player.id, name: player.name, birthdate: player.birthdate, adminNote: player.adminNote,
    approximateDate: hasApproximateDate(player.adminNote),
    photoUrl: player.photoId === null ? null : photoUrls[player.photoId] ?? null,
    values: Object.fromEntries(CARD_FIELDS.map((field) => [field, displayValue(player, field, photoUrls)])) as Record<CardField, string>,
  };
}

const rowFacts = (parts: (string | null | false)[]) => parts.filter(Boolean).join(", ") || "bez numura un pozīcijas";

const teamRowText = (row: TeamRosterRow) =>
  rowFacts([row.number !== null && `Nr. ${row.number}`, row.position, row.photoId !== null && "foto", row.hasLeft && "aizgājis"]);
const entryRowText = (row: EntryRosterRow) => rowFacts([row.number !== null && `Nr. ${row.number}`, row.position]);
const lineupRowText = (row: LineupRow) => rowFacts([
  row.side === "home" ? "mājinieki" : "viesi", row.number !== null && `Nr. ${row.number}`, row.isStarter === true && "pamatsastāvā", row.isStarter === false && "rezervē",
  row.isCaptain && "kapteinis", row.isGoalkeeper && "vārtsargs",
]);

/** Pairs of rows of A and B under one unique key. */
function pairs<Row extends { playerId: number }>(rows: readonly Row[], keptId: number, keyOf: (row: Row) => string) {
  const ofKept = new Map(rows.filter((row) => row.playerId === keptId).map((row) => [keyOf(row), row]));
  return rows.filter((row) => row.playerId !== keptId).flatMap((row) => {
    const kept = ofKept.get(keyOf(row));
    return kept ? [{ key: keyOf(row), a: kept, b: row }] : [];
  });
}

function conflictsOf(rows: PlayerMergeRows): PlayerMergeConflict[] {
  const keptId = rows.kept.id;
  const conflicts: PlayerMergeConflict[] = [];
  for (const pair of pairs(rows.teamRosters, keptId, (row) => `${row.teamId}-${row.seasonId}`)) {
    conflicts.push({ key: `team_rosters:${pair.key}`, table: "team_rosters", label: pair.b.label, a: { rowId: pair.a.id, text: teamRowText(pair.a) }, b: { rowId: pair.b.id, text: teamRowText(pair.b) } });
  }
  for (const pair of pairs(rows.entryRosters, keptId, (row) => String(row.entryId))) {
    conflicts.push({
      key: `entry_rosters:${pair.key}`, table: "entry_rosters", label: pair.b.label,
      a: { rowId: pair.a.id, text: entryRowText(pair.a) }, b: { rowId: pair.b.id, text: entryRowText(pair.b) },
      proposals: { a: rows.entryRowProposals[pair.a.id] ?? 0, b: rows.entryRowProposals[pair.b.id] ?? 0 },
    });
  }
  for (const pair of pairs(rows.lineups, keptId, (row) => String(row.gameId))) {
    conflicts.push({ key: `game_lineups:${pair.key}`, table: "game_lineups", label: pair.b.label, a: { rowId: pair.a.id, text: lineupRowText(pair.a) }, b: { rowId: pair.b.id, text: lineupRowText(pair.b) } });
  }
  const keptStaff = rows.staff.find((row) => row.playerId === keptId);
  const mergedStaff = rows.staff.find((row) => row.playerId === rows.merged.id);
  if (keptStaff && mergedStaff) {
    conflicts.push({ key: "staff", table: "staff", label: "Tas pats cilvēks vadībā", a: { rowId: keptStaff.id, text: keptStaff.name }, b: { rowId: mergedStaff.id, text: mergedStaff.name } });
  }
  return conflicts;
}

/** Events that will name A as both players (a goal by A assisted by B): the merge leaves them as they are. */
export function selfEventIds(rows: Pick<PlayerMergeRows, "kept" | "merged" | "events">): number[] {
  const after = (id: number | null) => (id === rows.merged.id ? rows.kept.id : id);
  return rows.events.filter((event) => event.playerId !== null && after(event.playerId) === after(event.secondPlayerId)).map((event) => event.id);
}

function warningsOf(rows: PlayerMergeRows, conflicts: readonly PlayerMergeConflict[]): string[] {
  const { kept, merged } = rows;
  const warnings: string[] = [];
  if (kept.birthdate !== merged.birthdate && !hasApproximateDate(kept.adminNote) && !hasApproximateDate(merged.adminNote)) {
    warnings.push(`Dažādi dzimšanas datumi (${formatIsoBirthdate(kept.birthdate)} un ${formatIsoBirthdate(merged.birthdate)}), neviens nav atzīmēts kā „${APPROXIMATE_DATE_NOTE}”.`);
  }
  const together = (table: ConflictTable) => conflicts.filter((conflict) => conflict.table === table);
  for (const conflict of together("game_lineups")) warnings.push(`Abi vienā spēlē (${conflict.label}) — tie ir divi cilvēki?`);
  for (const conflict of together("entry_rosters")) warnings.push(`Abi vienā pieteikumā (${conflict.label}).`);
  const bothActive = together("team_rosters").filter((conflict) => {
    const [a, b] = [conflict.a.rowId, conflict.b.rowId].map((id) => rows.teamRosters.find((row) => row.id === id)!);
    return !a.hasLeft && !b.hasLeft;
  });
  for (const conflict of bothActive) warnings.push(`Abi ir komandas sastāvā vienā sezonā (${conflict.label}).`);
  const numbers = (playerId: number) => rows.aliases.filter((alias) => alias.ownerId === playerId && alias.kind === "external_id");
  for (const number of numbers(merged.id)) {
    const other = numbers(kept.id).find((alias) => alias.sourceType === number.sourceType);
    if (other) warnings.push(`Divi dažādi viena avota (${number.sourceType}) numuri: ${other.value} un ${number.value}.`);
  }
  const selfEvents = selfEventIds(rows).length;
  if (selfEvents > 0) warnings.push(`Notikumos (${selfEvents}) viens ir autors, otrs — otrais spēlētājs (piem., piespēle): pēc apvienošanas abi būs viens cilvēks.`);
  return warnings;
}

const byId = <Row extends { id: number }>(rows: readonly Row[]) => [...rows].sort((x, y) => x.id - y.id);

/** Everything the merge reads, so a change in another tab or by the sync refuses the save. */
function versionOfRows(rows: PlayerMergeRows): string {
  const { kept, merged } = rows;
  return versionOf([
    kept, merged,
    byId(rows.teamRosters).map((row) => [row.id, row.playerId, row.teamId, row.seasonId, row.number, row.position, row.photoId, row.hasLeft]),
    byId(rows.entryRosters).map((row) => [row.id, row.playerId, row.entryId, row.number, row.position]),
    byId(rows.lineups).map((row) => [row.id, row.playerId, row.gameId, row.number, row.isStarter, row.isCaptain, row.isGoalkeeper]),
    byId(rows.events).map((row) => [row.id, row.playerId, row.secondPlayerId]),
    byId(rows.staff).map((row) => [row.id, row.playerId]),
    byId(rows.aliases).map((row) => [row.id, row.ownerId, row.kind, row.sourceType, row.value]),
    rows.answers,
    rows.protocolProposals,
  ]);
}

/**
 * A's values stay by default; one exception: A's birthdate marked approximate and B's exact — the exact one is the
 * better guess (and keeps A recognisable by name and date).
 */
export function defaultSides(kept: Pick<PlayerRow, "adminNote">, merged: Pick<PlayerRow, "adminNote">): Record<CardField, Side> {
  const sides = Object.fromEntries(CARD_FIELDS.map((field) => [field, "a"])) as Record<CardField, Side>;
  if (hasApproximateDate(kept.adminNote) && !hasApproximateDate(merged.adminNote)) sides.birthdate = "b";
  return sides;
}

/**
 * B's variants that move to A: every number, and the names A does not already have under `keptName` or a name
 * variant (those are deleted). The rest of the rule (the name that does not stay becomes a variant) is the save's.
 */
export function movedVariants(rows: Pick<PlayerMergeRows, "kept" | "merged" | "aliases">, keptName: string): AliasRow[] {
  const keptVariants = rows.aliases.filter((alias) => alias.ownerId === rows.kept.id && alias.kind === "name");
  const moved: AliasRow[] = [];
  for (const alias of rows.aliases.filter((row) => row.ownerId === rows.merged.id)) {
    const repeat = alias.kind === "name" && (sameName(alias.value, keptName)
      || [...keptVariants, ...moved.filter((row) => row.kind === "name")].some((other) => sameName(other.value, alias.value)));
    if (!repeat) moved.push(alias);
  }
  return moved;
}

export function planPlayerMergeOf(rows: PlayerMergeRows): PlayerMergePlan {
  const { kept, merged } = rows;
  const conflicts = conflictsOf(rows);
  const ofMerged = <Row extends { playerId: number | null }>(list: readonly Row[]) => list.filter((row) => row.playerId === merged.id).length;
  const moves = [
    { table: "team_rosters", label: "Komandu sastāvi", count: ofMerged(rows.teamRosters) },
    { table: "entry_rosters", label: "Pieteikumu sastāvi", count: ofMerged(rows.entryRosters) },
    { table: "game_lineups", label: "Spēļu sastāvi", count: ofMerged(rows.lineups) },
    { table: "game_events", label: "Spēļu notikumi (vārti, kartītes, maiņas)", count: rows.events.length },
    { table: "staff", label: "Saite ar vadību", count: ofMerged(rows.staff) },
    { table: "player_aliases", label: "Varianti (vārdi un avotu numuri)", count: movedVariants(rows, kept.name).length },
  ];
  const keptView = cardView(kept, rows.photoUrls);
  const mergedView = cardView(merged, rows.photoUrls);
  return {
    kept: keptView,
    merged: mergedView,
    fields: CARD_FIELDS.filter((field) => kept[field] !== merged[field]),
    moves,
    conflicts,
    warnings: warningsOf(rows, conflicts),
    answers: rows.answers,
    protocolProposals: rows.protocolProposals,
    defaults: defaultSides(kept, merged),
    version: versionOfRows(rows),
  };
}

/** A refusal of the choices against the plan rebuilt in the save; null — the choices fit. */
export function choicesProblem(plan: PlayerMergePlan, choices: PlayerMergeChoices): string | null {
  const open = plan.conflicts.filter((conflict) => choices.conflicts[conflict.key] === undefined);
  if (open.length > 0) return `Izvēlieties, kuru rindu paturēt: ${open.map((conflict) => conflict.label).join("; ")}.`;
  if (plan.warnings.length > 0 && !choices.confirmed) return "Pārbaudiet brīdinājumus un atzīmējiet „Tas ir viens cilvēks”.";
  return null;
}

/** The card values A gets from B: only the fields that differ and where the admin picked B. */
export function chosenCardValues(kept: PlayerRow, merged: PlayerRow, choices: PlayerMergeChoices): Partial<PlayerRow> {
  const values: Partial<Record<CardField, unknown>> = {};
  const defaults = defaultSides(kept, merged);
  for (const field of CARD_FIELDS) {
    if ((choices.fields[field] ?? defaults[field]) === "b" && kept[field] !== merged[field]) values[field] = merged[field];
  }
  return values as Partial<PlayerRow>;
}

/** The approximate-date marker as `hasApproximateDate` reads it: folded (no diacritics, case, extra spaces). */
const FOLDED_MARKER = foldForSearch(APPROXIMATE_DATE_NOTE);

/**
 * One line without the marker. The search runs on the folded text, as `hasApproximateDate` does, keeping for each
 * folded character the index of the original one, so "Datums  āptuvens" is found and removed from the original.
 */
function lineWithoutMarker(line: string): string {
  let text = line;
  for (;;) {
    const folded: { char: string; index: number }[] = [];
    [...text].reduce((offset, char) => {
      const piece = /\s/u.test(char) ? " " : char.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("lv");
      if (!(piece === " " && folded.at(-1)?.char === " ")) for (const part of piece) folded.push({ char: part, index: offset });
      return offset + char.length;
    }, 0);
    const at = folded.map((item) => item.char).join("").indexOf(FOLDED_MARKER);
    if (at < 0) break;
    const start = folded[at].index;
    const last = folded[at + FOLDED_MARKER.length - 1].index;
    text = `${text.slice(0, start)}; ${text.slice(last + [...text.slice(last)][0].length)}`;
  }
  return text.replace(/\s*([;,]\s*)+/g, "; ").replace(/:\s*;\s*/g, ": ").replace(/^[\s;,]+|[\s;,]+$/g, "");
}

/** The note without the approximate-date marker (and the separator next to it). */
function withoutApproximateDate(note: string): string {
  return note.split("\n").map(lineWithoutMarker).filter(Boolean).join("\n");
}

/**
 * The admin note A keeps: by default A's own with B's appended as "Apvienots ar #B: …", so a namesake hint is not
 * lost. The marker "datums aptuvens" belongs to the birthdate: the note says it exactly when the birthdate that stays
 * was approximate on its card. Otherwise a marker carried over from B would make A's exact date approximate, and the
 * sync would stop recognising A by name and date.
 */
export function mergedNoteOf(kept: Pick<PlayerRow, "adminNote">, merged: Pick<PlayerRow, "id" | "adminNote">, choice: NoteChoice, approximateDate: boolean): string | null {
  // Each note is cleaned of the marker first, so B's note that said only "datums aptuvens" leaves no empty line.
  const clean = (note: string | null) => (note === null ? "" : withoutApproximateDate(note.trim())) || null;
  const own = clean(kept.adminNote);
  const other = clean(merged.adminNote);
  let note: string | null;
  if (choice === "a") note = own;
  else if (choice === "b") note = other;
  else note = [own, other && other !== own ? `Apvienots ar #${merged.id}: ${other}` : null].filter(Boolean).join("\n") || null;
  const result = approximateDate ? noteWithApproximateDate(note, true) : note;
  // The note's marker must say exactly what the kept birthdate is: anything else changes how the sync matches A.
  if (hasApproximateDate(result) !== approximateDate) throw new Error("The merged note's approximate-date marker does not follow the kept birthdate.");
  return result;
}

/** Whether the birthdate A keeps was approximate on the card it comes from. */
export function keptDateIsApproximate(kept: Pick<PlayerRow, "adminNote">, merged: Pick<PlayerRow, "adminNote">, birthdateFrom: Side | undefined): boolean {
  const side = birthdateFrom ?? defaultSides(kept, merged).birthdate;
  return hasApproximateDate((side === "b" ? merged : kept).adminNote);
}

/** Whether a name variant of the kept player already says `name` (names compare by their words, as the sync does). */
export function sameName(a: string, b: string): boolean {
  return nameKey(a) === nameKey(b);
}
