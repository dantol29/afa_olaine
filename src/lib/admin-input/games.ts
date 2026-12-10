import { GAME_EVENT_KINDS, GAME_STATUSES, SIDES } from "@/db/schema";

import { parseOptionalId, parseOptionalInteger } from "@/lib/admin-input/sports";
import { parseBirthdateIso } from "@/lib/birthdate";
import { MIN_SHIRT_NUMBER, PLAYERS_PER_SIDE } from "@/lib/club-labels";

// Form input of the Spēles screens: the game's header and the parts of its protocol (events, lineup, staff, referees).
// Everything here is checked without the database; what needs it (the entry belongs to the championship, the player is
// in the lineup or the roster, the venue is free) is checked in the writes. Dates are stored as "YYYY-MM-DD" and times
// as "HH:MM" whatever the form shows; any other shape is refused, so a date typed as "09.05.2026" never reaches the
// database.

export type Side = (typeof SIDES)[number];
export type GameStatus = (typeof GAME_STATUSES)[number];
export type GameEventKind = (typeof GAME_EVENT_KINDS)[number];

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_NAME_LENGTH = 120;
const MAX_NOTE_LENGTH = 500;
const MAX_ROUND_LENGTH = 60;
const MAX_MINUTE = 200;
const MAX_ADDED_MINUTES = 30;
const MAX_SECOND = 59;
const MAX_ATTENDANCE = 200_000;
const MAX_SHIRT_NUMBER = 999;
const MAX_PERIODS = 6;
const MAX_PERIOD_MINUTES = 120;
const MAX_SCORE = 99;
/** A known end further from the start than this is a typing slip (17:50 for a game from 18:00), not a game. */
export const MAX_KNOWN_GAME_MINUTES = 6 * 60;
const MINUTES_PER_DAY = 24 * 60;

function clockMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/** A real calendar date in the stored shape; "2026-02-30" and "09.05.2026" are not. */
export function isIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").replace(/\s+/g, " ").trim();
}

/** An optional whole number inside a range; empty is none. */
function parseBounded(raw: FormDataEntryValue | null, min: number, max: number): number | null | "invalid" {
  const value = parseOptionalInteger(raw);
  if (value === null || value === "invalid") return value;
  return value >= min && value <= max ? value : "invalid";
}

/** The two numbers of the quick score entry on the admin home: both are required. */
export function parseQuickScore(formData: FormData): { homeScore: number; awayScore: number } | { error: string } {
  const homeScore = parseBounded(formData.get("homeScore"), 0, MAX_SCORE);
  const awayScore = parseBounded(formData.get("awayScore"), 0, MAX_SCORE);
  if (homeScore === "invalid" || awayScore === "invalid") return { error: `Rezultātam jābūt veselam skaitlim no 0 līdz ${MAX_SCORE}.` };
  if (homeScore === null || awayScore === null) return { error: "Norādiet abu pušu rezultātu." };
  return { homeScore, awayScore };
}

export function oppositeSide(side: Side): Side {
  return side === "home" ? "away" : "home";
}

export function isSide(value: string): value is Side {
  return (SIDES as readonly string[]).includes(value);
}

export type SideChoice = { kind: "entry"; entryId: number } | { kind: "opponent"; opponentId: number };

function parseSide(formData: FormData, side: Side): SideChoice | { error: string } {
  const label = side === "home" ? "Saimnieku" : "Viesu";
  const kind = text(formData, `${side}Kind`);
  if (kind === "entry") {
    const entryId = parseOptionalId(formData.get(`${side}EntryId`));
    return entryId === null || entryId === "invalid" ? { error: `${label} pusei jāizvēlas mūsu pieteikums.` } : { kind, entryId };
  }
  if (kind === "opponent") {
    const opponentId = parseOptionalId(formData.get(`${side}OpponentId`));
    return opponentId === null || opponentId === "invalid" ? { error: `${label} pusei jāizvēlas pretinieks.` } : { kind, opponentId };
  }
  return { error: `${label} pusei jāizvēlas: mūsu pieteikums vai pretinieks.` };
}

/** The game's header: sides, when and where, state, score and the format that replaces the championship's. */
export function parseGameInput(formData: FormData) {
  const championshipId = parseOptionalId(formData.get("championshipId"));
  const home = parseSide(formData, "home");
  const away = parseSide(formData, "away");
  const date = text(formData, "date");
  const startTime = text(formData, "startTime");
  const endTime = text(formData, "endTime") || null;
  const venue = text(formData, "venue");
  const status = text(formData, "status") || "normal";
  const homeScore = parseBounded(formData.get("homeScore"), 0, MAX_SCORE);
  const awayScore = parseBounded(formData.get("awayScore"), 0, MAX_SCORE);
  const homePenalties = parseBounded(formData.get("homePenalties"), 0, MAX_SCORE);
  const awayPenalties = parseBounded(formData.get("awayPenalties"), 0, MAX_SCORE);
  const playersPerSide = parseOptionalInteger(formData.get("playersPerSide"));
  const periods = parseBounded(formData.get("periods"), 1, MAX_PERIODS);
  const periodMinutes = parseBounded(formData.get("periodMinutes"), 1, MAX_PERIOD_MINUTES);
  const attendance = parseBounded(formData.get("attendance"), 0, MAX_ATTENDANCE);
  const round = text(formData, "round");
  const notes = text(formData, "notes");

  if (championshipId === null || championshipId === "invalid") return { error: "Jāizvēlas čempionāts." } as const;
  if ("error" in home) return home;
  if ("error" in away) return away;
  if (home.kind === "opponent" && away.kind === "opponent") return { error: "Vismaz vienai pusei jābūt mūsu pieteikumam." } as const;
  if (home.kind === "entry" && away.kind === "entry" && home.entryId === away.entryId) {
    return { error: "Spēlē nevar tikties viens un tas pats pieteikums." } as const;
  }
  if (!date) return { error: "Datums ir obligāts." } as const;
  if (!isIsoDate(date)) return { error: "Datumam jābūt derīgam (GGGG-MM-DD)." } as const;
  if (!startTime) return { error: "Sākuma laiks ir obligāts." } as const;
  if (!TIME.test(startTime)) return { error: "Sākuma laikam jābūt formātā SS:MM." } as const;
  if (endTime !== null && !TIME.test(endTime)) return { error: "Faktisko beigu laikam jābūt formātā SS:MM." } as const;
  if (endTime === startTime) return { error: "Faktiskās beigas nevar sakrist ar sākumu: atstājiet lauku tukšu vai norādiet īsto laiku." } as const;
  if (endTime !== null) {
    const length = (clockMinutes(endTime) - clockMinutes(startTime) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    if (length > MAX_KNOWN_GAME_MINUTES) {
      return { error: `Faktiskās beigas ir vairāk nekā ${MAX_KNOWN_GAME_MINUTES / 60} stundas pēc sākuma. Pārbaudiet laiku vai atstājiet lauku tukšu.` } as const;
    }
  }
  if (!venue) return { error: "Vieta ir obligāta." } as const;
  if (venue.length > MAX_NAME_LENGTH) return { error: "Vietas nosaukums ir pārāk garš." } as const;
  if (!(GAME_STATUSES as readonly string[]).includes(status)) return { error: "Nederīgs spēles stāvoklis." } as const;
  if (homeScore === "invalid" || awayScore === "invalid") return { error: `Rezultātam jābūt veselam skaitlim no 0 līdz ${MAX_SCORE}.` } as const;
  if ((homeScore === null) !== (awayScore === null)) return { error: "Norādiet abu pušu rezultātu vai nevienu." } as const;
  if (homePenalties === "invalid" || awayPenalties === "invalid") return { error: `Pēcspēles sitienu rezultātam jābūt veselam skaitlim no 0 līdz ${MAX_SCORE}.` } as const;
  if ((homePenalties === null) !== (awayPenalties === null)) return { error: "Norādiet abu pušu pēcspēles sitienu rezultātu vai nevienu." } as const;
  if (playersPerSide === "invalid" || (playersPerSide !== null && !(PLAYERS_PER_SIDE as readonly number[]).includes(playersPerSide))) {
    return { error: "Spēlētāju skaitam jābūt 5, 7, 9 vai 11." } as const;
  }
  if (periods === "invalid" || periodMinutes === "invalid") return { error: "Puslaiku skaitam un minūtēm jābūt pozitīviem veseliem skaitļiem." } as const;
  if ((periods === null) !== (periodMinutes === null)) return { error: "Norādiet gan puslaiku skaitu, gan minūtes, vai nevienu." } as const;
  if (attendance === "invalid") return { error: "Skatītāju skaitam jābūt veselam skaitlim." } as const;
  if (round.length > MAX_ROUND_LENGTH) return { error: "Kārta ir pārāk gara." } as const;
  if (notes.length > MAX_NOTE_LENGTH) return { error: "Piezīme ir pārāk gara." } as const;

  return {
    championshipId, home, away, date, startTime, endTime, venue, status: status as GameStatus,
    homeScore, awayScore, homePenalties, awayPenalties, extraTime: formData.get("extraTime") === "on",
    playersPerSide, periods, periodMinutes, attendance, round: round || null, notes: notes || null,
    saveAnyway: formData.get("saveAnyway") === "on",
  } as const;
}

/** A person of the protocol typed as text or picked by number, never both (the database refuses both too). */
function parsePerson(formData: FormData, idField: string, nameField: string, label: string) {
  const id = parseOptionalId(formData.get(idField));
  const name = text(formData, nameField);
  if (id === "invalid") return { error: `Nederīgs ${label}.` } as const;
  if (id !== null && name) return { error: `${label}: izvēlieties no saraksta vai ierakstiet vārdu, ne abus.` } as const;
  if (name.length > MAX_NAME_LENGTH) return { error: `${label}: vārds ir pārāk garš.` } as const;
  return { id, name: name || null } as const;
}

/** One line of the protocol: kind, side, the author, the second person (assist, the player going off), the time. */
export function parseGameEventInput(formData: FormData) {
  const kind = text(formData, "kind");
  const side = text(formData, "side");
  const author = parsePerson(formData, "playerId", "playerName", "spēlētājs");
  const second = parsePerson(formData, "secondPlayerId", "secondPlayerName", "otrais dalībnieks");
  const minute = parseBounded(formData.get("minute"), 0, MAX_MINUTE);
  const addedMinutes = parseBounded(formData.get("addedMinutes"), 0, MAX_ADDED_MINUTES);
  const second_ = parseBounded(formData.get("second"), 0, MAX_SECOND);

  if (!(GAME_EVENT_KINDS as readonly string[]).includes(kind)) return { error: "Jāizvēlas notikuma veids." } as const;
  if (!isSide(side)) return { error: "Jāizvēlas puse." } as const;
  if (author.error !== undefined) return author;
  if (second.error !== undefined) return second;
  if (minute === "invalid") return { error: `Minūtei jābūt veselam skaitlim no 0 līdz ${MAX_MINUTE}.` } as const;
  if (addedMinutes === "invalid") return { error: `Pievienotajām minūtēm jābūt veselam skaitlim no 0 līdz ${MAX_ADDED_MINUTES}.` } as const;
  if (second_ === "invalid") return { error: `Sekundēm jābūt veselam skaitlim no 0 līdz ${MAX_SECOND}.` } as const;
  if (addedMinutes !== null && minute === null) return { error: "Pievienotās minūtes nevar būt bez minūtes." } as const;

  return {
    kind: kind as GameEventKind, side, playerId: author.id, playerName: author.name,
    secondPlayerId: second.id, secondPlayerName: second.name, minute, addedMinutes, second: second_,
  } as const;
}

function parseStarter(raw: FormDataEntryValue | null): boolean | null | "invalid" {
  const value = String(raw ?? "").trim();
  if (value === "") return null;
  if (value === "1") return true;
  if (value === "0") return false;
  return "invalid";
}

function parseLineupNumber(raw: FormDataEntryValue | null): number | null | "invalid" {
  return parseBounded(raw, MIN_SHIRT_NUMBER, MAX_SHIRT_NUMBER);
}

/** The details of a lineup row: number, starter or substitute (empty: not told), captain, goalkeeper. */
export function parseLineupDetails(formData: FormData) {
  const number = parseLineupNumber(formData.get("number"));
  const isStarter = parseStarter(formData.get("isStarter"));
  if (number === "invalid") return { error: `Numuram jābūt veselam skaitlim no ${MIN_SHIRT_NUMBER} līdz ${MAX_SHIRT_NUMBER}.` } as const;
  if (isStarter === "invalid") return { error: "Nederīga atzīme: sastāvā / rezervē." } as const;
  return { number, isStarter, isCaptain: formData.get("isCaptain") === "on", isGoalkeeper: formData.get("isGoalkeeper") === "on" } as const;
}

/** A player added to the game's lineup: one of the club's players, or a new one the admin types in (name and birthdate). */
export function parseLineupInput(formData: FormData) {
  const side = text(formData, "side");
  const details = parseLineupDetails(formData);
  const playerId = parseOptionalId(formData.get("playerId"));
  const newName = text(formData, "newName");
  const newBirthdate = text(formData, "newBirthdate");

  if (!isSide(side)) return { error: "Jāizvēlas puse." } as const;
  if (details.error !== undefined) return details;
  if (playerId === "invalid") return { error: "Nederīgs spēlētājs." } as const;
  if (playerId !== null && (newName || newBirthdate)) {
    return { error: "Izvēlieties spēlētāju no saraksta vai pievienojiet jaunu, ne abus." } as const;
  }
  if (playerId !== null) return { side, ...details, player: { kind: "existing", playerId } } as const;
  if (!newName) return { error: "Izvēlieties spēlētāju vai ierakstiet jaunā spēlētāja vārdu." } as const;
  if (newName.length > MAX_NAME_LENGTH) return { error: "Vārds ir pārāk garš." } as const;
  if (!newBirthdate) return { error: "Jaunam spēlētājam dzimšanas datums ir obligāts." } as const;
  const birthdate = parseBirthdateIso(newBirthdate);
  if (!birthdate.ok) return { error: birthdate.error } as const;
  return { side, ...details, player: { kind: "new", name: newName, birthdate: birthdate.value } } as const;
}

/** The club's people in a game: one of the staff, or a new hidden one by name; the role as the protocol writes it. */
export function parseGameStaffInput(formData: FormData) {
  const side = text(formData, "side");
  const staffId = parseOptionalId(formData.get("staffId"));
  const newName = text(formData, "newName");
  const roleText = text(formData, "roleText");

  if (!isSide(side)) return { error: "Jāizvēlas puse." } as const;
  if (staffId === "invalid") return { error: "Nederīgs cilvēks." } as const;
  if (staffId !== null && newName) return { error: "Izvēlieties cilvēku no saraksta vai ierakstiet jaunu vārdu, ne abus." } as const;
  if (staffId === null && !newName) return { error: "Izvēlieties cilvēku vai ierakstiet vārdu." } as const;
  if (newName.length > MAX_NAME_LENGTH || roleText.length > MAX_NAME_LENGTH) return { error: "Teksts ir pārāk garš." } as const;
  return { side, roleText: roleText || null, staffId, newName: newName || null } as const;
}

/** The role of a staff or referee row, as the protocol writes it; empty means none. */
export function parseRoleTextInput(formData: FormData) {
  const roleText = text(formData, "roleText");
  if (roleText.length > MAX_NAME_LENGTH) return { error: "Teksts ir pārāk garš." } as const;
  return { roleText: roleText || null } as const;
}

export function parseRefereeInput(formData: FormData) {
  const name = text(formData, "name");
  const roleText = text(formData, "roleText");
  if (!name) return { error: "Tiesneša vārds ir obligāts." } as const;
  if (name.length > MAX_NAME_LENGTH || roleText.length > MAX_NAME_LENGTH) return { error: "Teksts ir pārāk garš." } as const;
  return { name, roleText: roleText || null } as const;
}
