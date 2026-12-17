// Builders of invented sync data for the pure sync tests: connections, a database snapshot and what the connections
// read. Every club, person, number and venue here is made up.
import { rigaInstant } from "@/lib/rules/time";
import type {
  Alias, Connection, ConnectionRead, GameRow, KnownGame, ObservedGame, ObservedProtocol, ObservedRosterRow, ObservedSide,
  ProtocolRows, StoredProposal, SyncSnapshot,
} from "@/lib/sync/types";

export const SPORT = { id: 1, key: "football" };
export const CHAMPIONSHIP = 10;
export const OTHER_CHAMPIONSHIP = 20;
export const BLACK = { entryId: 1, sourceId: 101, clubId: "1003", cid: "5003" };
export const ORANGE = { entryId: 2, sourceId: 102, clubId: "1004", cid: "5003" };
export const OPPONENT = { id: 50, name: "FK Izdomājums", clubId: "2001" };
export const OTHER_OPPONENT = { id: 51, name: "SK Piemērs", clubId: "2002" };
export const VENUE = { id: 70, name: "Parauga stadions" };
export const OTHER_VENUE = { id: 71, name: "Demo halle" };

export const lffTeamUrl = (clubId: string, cid: string) => `https://lff.lv/klubi/afa-parauga-${clubId}/?cid=${cid}`;

export function connection(over: Partial<Connection> & { clubId?: string; cid?: string } = {}): Connection {
  const { clubId = BLACK.clubId, cid = BLACK.cid, ...rest } = over;
  return {
    sourceId: BLACK.sourceId, type: "lff", entryId: BLACK.entryId, championshipId: CHAMPIONSHIP,
    sportId: SPORT.id, sportKey: SPORT.key, seasonName: "2026", enabled: true, scheduled: true, links: { team: lffTeamUrl(clubId, cid) }, ...rest,
  };
}

export const blackConnection = () => connection();
export const orangeConnection = () => connection({ sourceId: ORANGE.sourceId, entryId: ORANGE.entryId, clubId: ORANGE.clubId });

export const nameAlias = (value: string): Alias => ({ kind: "name", sourceType: null, value });
export const numberAlias = (sourceType: string, value: string): Alias => ({ kind: "external_id", sourceType, value });

export function side(name: string, externalId: string | null = null, logoUrl: string | null = null): ObservedSide {
  return { name, externalId, logoUrl };
}
export const blackSide = () => side("AFA Parauga Black", BLACK.clubId);
export const orangeSide = () => side("AFA Parauga Orange", ORANGE.clubId);
export const opponentSide = () => side(OPPONENT.name, OPPONENT.clubId);

export function protocol(over: Partial<ObservedProtocol> = {}): ObservedProtocol {
  return { events: [], lineups: [], coaches: [], referees: [], attendance: null, extraTime: false, decisionText: null, ...over };
}

export function observed(over: Partial<ObservedGame> = {}): ObservedGame {
  return {
    sourceId: BLACK.sourceId, sourceType: "lff", externalId: "9001", date: "2026-05-02", time: "10:00",
    home: blackSide(), away: opponentSide(), venueText: VENUE.name, score: null, shootout: null, status: "normal",
    round: null, protocolUrl: null, protocol: { kind: "skipped" }, ...over,
  };
}

export function readOk(sourceId: number, games: ObservedGame[], over: Partial<Extract<ConnectionRead, { state: "read" }>> = {}): ConnectionRead {
  return { sourceId, state: "read", list: "full", games, roster: null, teams: [], problems: [], ...over };
}

export const rosterRow = (sequence: number, name: string, birthDate: string | null, personId: string | null = null, position: string | null = null): ObservedRosterRow =>
  ({ sequence, name, birthDate, personId, position });

export function player(id: number, name: string, birthdate: string, over: Partial<SyncSnapshot["players"][number]> = {}): SyncSnapshot["players"][number] {
  return { id, name, birthdate, adminNote: null, status: "active", nameVariants: [], externalIds: [], ...over };
}

export const emptyRows = (): ProtocolRows => ({ events: [], lineups: [], staff: [], referees: [] });

export function gameRow(over: Partial<GameRow> = {}): GameRow {
  return {
    id: 500, homeEntryId: BLACK.entryId, homeOpponentId: null, awayEntryId: null, awayOpponentId: OPPONENT.id,
    venueId: VENUE.id, date: "2026-05-02", startTime: "10:00", endTime: null, homeScore: null, awayScore: null,
    extraTime: false, homePenalties: null, awayPenalties: null, status: "normal", round: null, playersPerSide: null,
    periods: null, periodMinutes: null, attendance: null, notes: null, createdAt: 0, ...over,
  };
}

export function knownGame(over: Omit<Partial<KnownGame>, "row"> & { row?: Partial<GameRow> } = {}): KnownGame {
  const { row, ...rest } = over;
  const built = gameRow({ ...row, ...(over.id !== undefined ? { id: over.id } : {}) });
  return {
    id: built.id, row: built, links: [{ sourceId: BLACK.sourceId, externalId: "9001", url: null }], protocol: emptyRows(),
    manualFields: [], protocolManual: false, protocolVersion: null, lastAuditId: 1, ...rest,
  };
}

export function proposal(over: Partial<StoredProposal>): StoredProposal {
  return {
    id: 1, sourceId: BLACK.sourceId, gameId: null, kind: "manual_differs", subjectKey: "", status: "open", before: null,
    after: null, answerPersonId: null, answerSide: null, ...over,
  };
}

export function snapshot(over: Partial<SyncSnapshot> = {}): SyncSnapshot {
  return {
    connections: [blackConnection(), orangeConnection()],
    entries: [
      { id: BLACK.entryId, championshipId: CHAMPIONSHIP, name: "AFA Parauga Black", aliases: [] },
      { id: ORANGE.entryId, championshipId: CHAMPIONSHIP, name: "AFA Parauga Orange", aliases: [] },
    ],
    opponents: [
      { id: OPPONENT.id, sportId: SPORT.id, name: OPPONENT.name, aliases: [], logoPhotoId: null, logoUrl: null, logoManual: false },
      { id: OTHER_OPPONENT.id, sportId: SPORT.id, name: OTHER_OPPONENT.name, aliases: [nameAlias("Piemērs SK")], logoPhotoId: null, logoUrl: null, logoManual: false },
    ],
    venues: [
      { id: VENUE.id, name: VENUE.name, aliases: [nameAlias("Parauga st.")] },
      { id: OTHER_VENUE.id, name: OTHER_VENUE.name, aliases: [] },
    ],
    players: [], staff: [], entryRosters: new Map(), games: [], proposals: [], ignoredNumbers: new Set(), ...over,
  };
}

/** An instant in Riga, for "now". */
export const riga = (date: string, time: string) => rigaInstant(date, time);
const HOUR = 60 * 60 * 1000;
export const hoursAfter = (date: string, time: string, hours: number) => riga(date, time) + hours * HOUR;

/** Every order of a small list (for order-independence checks). */
export function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
}
