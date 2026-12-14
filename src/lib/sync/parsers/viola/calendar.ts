// The list of games of a Viola season. The calendar page itself has no rows: its table is filled by a script from a
// JSON answer ({ total, shown, fields, items }, one array of cells per game). This parser reads that answer's text.
// Pure: no network, no database, never throws.
import { normalizeText, parseDottedDate, parseHhMm } from "../html";
import {
  failed, finish, guard, notThisPage,
  type HhMm, type IsoDate, type ListParseResult, type Note, type RowRef, type Score, type SourceText, type Unread,
} from "../result";
import type { ViolaTeamRef } from "./game";

/** `logoPath`: the team's picture as a path on the tournament's own host; null when the answer names none. */
export type ViolaListTeam = ViolaTeamRef & { logoPath: string | null };
export type ViolaCalendarRow = {
  sequence: number; // position among the items of the answer, from 0
  externalId: string | null; // idGame
  date: IsoDate;
  time: HhMm | null;
  leagueText: SourceText | null;
  home: ViolaListTeam;
  away: ViolaListTeam;
  venueText: SourceText | null; // Place
  ended: boolean;
  /** Only for an ended game. */
  score: Score | null;
  /** The game page as a path on the tournament's own host: /kalendars/<idGame>/. */
  gameUrl: string | null;
};
export type ViolaCalendar = { seasonId: string; rows: ViolaCalendarRow[] };
export type ViolaCalendarExpectation = { seasonId: string };

/** The path of the request that returns the games of a season; the host is the tournament's own. The answer does not
 *  say which season it is for, so the caller must request the season it expects. */
export function violaCalendarPath(seasonId: string): string {
  return `/rmodel.php?action=mytable&name=calendar&state=${encodeURIComponent(JSON.stringify({ filter: { Season: Number(seasonId) } }))}`;
}

const GAME_PATH_PREFIX = "/kalendars/";
const REQUIRED_FIELDS = ["idGame", "Date", "Time", "Ended", "idTeam1", "Team1", "idTeam2", "Team2", "Result1", "Result2", "Place"] as const;
// If a later version of the answer names the season of each row, a row of another season means the wrong answer.
const SEASON_FIELDS = ["Season", "idSeason"] as const;
const FIELDS_ROW: RowRef = { part: "page", index: 0 };

type Answer = { total: unknown; shown: unknown; fields: string[]; items: unknown[] };

function readAnswer(body: string): Answer | ReturnType<typeof failed> {
  if (typeof body !== "string" || body.trim() === "") return failed("badInput", "empty answer");
  if (body.trimStart().startsWith("<")) return failed("notHtml", "the answer is a page, not JSON");
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return failed("layoutUnknown", "the answer is not complete JSON: it may be cut off");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return failed("layoutUnknown", "the answer is not an object");
  const { total, shown, fields, items } = parsed as Record<string, unknown>;
  if (!Array.isArray(items)) return failed("layoutUnknown", "no items array");
  if (!Array.isArray(fields) || !fields.every((name) => typeof name === "string")) {
    // An empty answer may come without the field list; with rows the list is needed to read them.
    return items.length === 0 ? { total, shown, fields: [], items } : failed("layoutUnknown", "no fields array");
  }
  return { total, shown, fields: fields as string[], items };
}

const cellText = (cell: unknown): string => (typeof cell === "string" || typeof cell === "number" ? normalizeText(String(cell)) : "");
const idOrNull = (value: string): string | null => (/^\d+$/.test(value) ? value : null);

// A plain image file name: nothing that could leave the team's folder.
const LOGO_FILE = /^[^/\\?#]+\.(jpe?g|png|gif|webp)$/i;

/** Where the tournament's pages show a team's picture, from the list's season-team number and file name. */
function logoPath(seasonTeam: unknown, file: unknown): string | null {
  const id = idOrNull(cellText(seasonTeam));
  return id !== null && typeof file === "string" && LOGO_FILE.test(file) ? `/img/seasonsteams/${id}/titlepic/${encodeURIComponent(file)}` : null;
}

/** Reads the answer of `/rmodel.php?action=mytable&name=calendar` for one season. */
export function parseViolaCalendar(body: string, expect: ViolaCalendarExpectation): ListParseResult<ViolaCalendar> {
  return guard(() => {
    if (!/^\d+$/.test(expect.seasonId)) return failed("badInput", "the expected season is not a number");
    const answer = readAnswer(body);
    if ("kind" in answer) return answer;
    const { fields, items } = answer;
    const count = (value: unknown) => (typeof value === "number" || typeof value === "string" ? idOrNull(String(value).trim()) : null);
    const total = count(answer.total);
    const shown = count(answer.shown);

    if (items.length === 0) {
      // Like LFF: no real answer for a season without games has been seen, and a wrong season can answer "total 0" too,
      // so an empty list is never «no games» (nothing may be marked as vanished from it).
      return failed("emptyListUnconfirmed", "the answer has no items");
    }

    const column = new Map(fields.map((name, position) => [name, position]));
    const missing = REQUIRED_FIELDS.filter((name) => !column.has(name));
    if (missing.length > 0) return failed("layoutUnknown", `fields missing: ${missing.join(", ")}`);
    const seasonColumn = SEASON_FIELDS.find((name) => column.has(name));

    const unread: Unread[] = [];
    const notes: Note[] = [];
    const rows: ViolaCalendarRow[] = [];
    const seenIds = new Set<string>();
    let otherSeason: string | null = null;

    items.forEach((item, index) => {
      const at: RowRef = { part: "fixtures", index };
      if (!Array.isArray(item) || item.length !== fields.length) {
        unread.push({ code: "unknownRow", at, detail: Array.isArray(item) ? `${item.length} cells, ${fields.length} fields` : "item is not a list of cells" });
        return;
      }
      const cell = (name: string) => cellText(item[column.get(name) as number]);

      if (seasonColumn && cell(seasonColumn) !== "" && cell(seasonColumn) !== expect.seasonId) {
        otherSeason ??= cell(seasonColumn);
        return;
      }

      const date = parseDottedDate(cell("Date"));
      if (date === null) {
        unread.push({ code: "rowWithoutDate", at, detail: "unreadable Date" });
        return;
      }
      // The logo fields are extra: a list without them is still read.
      const raw = (name: string) => (column.has(name) ? item[column.get(name) as number] : undefined);
      const team = (number: "1" | "2"): ViolaListTeam => ({
        name: cell(`Team${number}`), teamId: idOrNull(cell(`idTeam${number}`)), logoPath: logoPath(raw(`idSeasonTeam${number}`), raw(`TeamLogo${number}`)),
      });
      const home = team("1");
      const away = team("2");
      if (home.name === "" || away.name === "") {
        unread.push({ code: "rowWithoutClubs", at, detail: "empty team name" });
        return;
      }

      const externalId = idOrNull(cell("idGame"));
      if (externalId === null) notes.push({ code: "noExternalId", at });
      else {
        if (seenIds.has(externalId)) notes.push({ code: "duplicateExternalId", at, detail: `idGame ${externalId}` });
        seenIds.add(externalId);
      }

      const time = parseHhMm(cell("Time"));
      if (time === null) notes.push({ code: "noTime", at, ...(cell("Time") === "" ? {} : { detail: "unreadable Time" }) });
      const venueText = cell("Place") === "" ? null : cell("Place");
      if (venueText === null) notes.push({ code: "noVenue", at });

      const endedText = cell("Ended");
      const ended = endedText === "1";
      if (endedText !== "0" && endedText !== "1") unread.push({ code: "unknownResultMark", at, detail: `Ended "${endedText.slice(0, 20)}"` });

      let score: Score | null = null;
      if (ended) {
        const [first, second] = [cell("Result1"), cell("Result2")];
        if (/^\d+$/.test(first) && /^\d+$/.test(second)) score = { home: Number(first), away: Number(second) };
        else unread.push({ code: "unreadableScore", at, detail: "ended game without a readable result" });
      }

      rows.push({
        sequence: index, externalId, date, time, leagueText: cell("League") === "" ? null : cell("League"), home, away, venueText, ended, score,
        gameUrl: externalId === null ? null : `${GAME_PATH_PREFIX}${externalId}/`,
      });
    });

    if (otherSeason !== null) return notThisPage({ seasonId: expect.seasonId }, { seasonId: otherSeason });
    // The answer states how many games there are; without it, or with another number, the list may be incomplete.
    if (total === null) {
      unread.push({ code: "unknownRow", at: FIELDS_ROW, detail: "the answer has no readable total" });
    } else if (Number(total) !== items.length) {
      unread.push({ code: "unknownRow", at: FIELDS_ROW, detail: `the answer says total ${total} but holds ${items.length} items` });
    }
    if (shown !== null && Number(shown) !== items.length) {
      unread.push({ code: "unknownRow", at: FIELDS_ROW, detail: `the answer says shown ${shown} but holds ${items.length} items` });
    }
    return finish({ seasonId: expect.seasonId, rows }, unread, notes);
  });
}
