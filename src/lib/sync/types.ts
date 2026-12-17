// Types passed between the stages of the sync: read (network, no database) → snapshot (database read) → plan (pure
// functions) → write. Everything here is data; nothing imports the database client.
import type { GAME_EVENT_KINDS, GAME_STATUSES, games } from "@/db/schema";
import type { MatchablePlayer, PersonCandidate } from "@/lib/preview/person-match";
import type { RosterRowState } from "@/lib/preview/roster-plan";
import type { HhMm, IsoDate, Score, Side, SourceText } from "@/lib/sync/parsers/result";

export type { HhMm, IsoDate, Score, Side, SourceText };

export type SourceType = "lff" | "viola";
export type GameEventKind = (typeof GAME_EVENT_KINDS)[number];
export type GameStatus = (typeof GAME_STATUSES)[number];
export type GameRow = typeof games.$inferSelect;

/** One connection of an entry to a source (a `sources` row with its links). */
export type Connection = {
  sourceId: number; type: SourceType; entryId: number; championshipId: number;
  sportId: number; sportKey: string; enabled: boolean;
  /** The name of its championship's season: its year is compared with the games read. */
  seasonName: string;
  /** Read by the schedule and «Palaist ielādi tagad»; otherwise only by hand. */
  scheduled: boolean;
  /** source_links: name → url. */
  links: Record<string, string>;
};

// ---------------------------------------------------------------------------
// What a connection read (normalized parser output)
// ---------------------------------------------------------------------------

export type ObservedPerson = { name: SourceText; personId: string | null };
/** `externalId` is the club number on LFF and the team number on Viola. */
export type ObservedSide = { name: SourceText; externalId: string | null; logoUrl: string | null };
export type ObservedGame = {
  sourceId: number; sourceType: SourceType;
  /** data-id on LFF, idGame on Viola. */
  externalId: string | null;
  date: IsoDate; time: HhMm | null; home: ObservedSide; away: ObservedSide;
  venueText: SourceText | null; score: Score | null; shootout: Score | null;
  /** From the result marks: "normal" without any, null when they cannot be understood (the stored status stays). */
  status: "normal" | "postponed" | "technical" | "cancelled" | null;
  round: SourceText | null; protocolUrl: string | null; protocol: ProtocolRead;
};
export type ProtocolRead =
  | { kind: "skipped" }
  | { kind: "unread"; reason: string }
  | { kind: "read"; protocol: ObservedProtocol };
export type ObservedProtocol = {
  /** null: the page has no feed (youth LFF games). */
  events: ObservedEvent[] | null;
  /** null: the page has no lineups. */
  lineups: ObservedLineupRow[] | null;
  coaches: ObservedCoach[]; referees: ObservedReferee[]; attendance: number | null;
  /** Only a decision of a disciplinary committee stands in place of the protocol (an awarded result): its text. Otherwise null. */
  decisionText: SourceText | null;
  /** undefined: the source does not say (Viola has no extra time mark). */
  extraTime: boolean | undefined;
};
export type ObservedEvent = {
  kind: GameEventKind; side: Side | null; minute: number | null; addedMinutes: number | null;
  second: number | null; sequence: number; player: ObservedPerson | null; secondPlayer: ObservedPerson | null;
};
export type ObservedLineupRow = {
  side: Side; sequence: number; number: number | null; person: ObservedPerson;
  isStarter: boolean | null; isCaptain: boolean; isGoalkeeper: boolean;
};
export type ObservedCoach = { side: Side; sequence: number; name: SourceText; roleText: SourceText | null };
export type ObservedReferee = { sequence: number; name: SourceText; roleText: SourceText | null };
/** `position` is one of the club's positions or null. */
export type ObservedRosterRow = {
  sequence: number; personId: string | null; name: SourceText; birthDate: IsoDate | null; position: string | null;
};
export type ConnectionRead =
  | {
    sourceId: number; state: "read"; list: "full" | "partial"; games: ObservedGame[];
    /** null: the source type has no roster page (Viola). */
    roster: { complete: boolean; rows: ObservedRosterRow[] } | null;
    /** Every team of the list (Viola: "which one is ours"). */
    teams: ObservedSide[];
    /** Codes and numbers only, never names of people. */
    problems: string[];
  }
  | { sourceId: number; state: "error"; error: string }
  | { sourceId: number; state: "notInRun" };

// ---------------------------------------------------------------------------
// Snapshot of the database (only what the plan needs)
// ---------------------------------------------------------------------------

export type Alias = { kind: "name" | "external_id"; sourceType: string | null; value: string };
export type ExternalId = { sourceType: string; value: string };

/** A game's protocol as stored, without ids and timestamps. Events by sequence, the other parts by id. */
export type ProtocolRows = {
  events: ProtocolEventRow[];
  lineups: ProtocolLineupRow[];
  staff: ProtocolStaffRow[];
  referees: ProtocolRefereeRow[];
};
export type ProtocolEventRow = {
  kind: GameEventKind; side: Side; playerId: number | null; playerName: string | null;
  secondPlayerId: number | null; secondPlayerName: string | null;
  minute: number | null; addedMinutes: number | null; second: number | null; sequence: number | null;
};
export type ProtocolLineupRow = {
  side: Side; playerId: number; number: number | null; isStarter: boolean | null; isCaptain: boolean; isGoalkeeper: boolean;
};
export type ProtocolStaffRow = { side: Side; staffId: number; roleText: string | null };
export type ProtocolRefereeRow = { name: string; roleText: string | null };

/** Game fields the sync may change. A pair (score, penalties) is one field. */
export type GameField =
  | "date" | "startTime" | "venueId" | "score" | "penalties" | "extraTime" | "status" | "round" | "attendance";

export type KnownGame = {
  id: number; row: GameRow;
  links: { sourceId: number; externalId: string | null; url: string | null }[];
  protocol: ProtocolRows;
  /** From the journal (solve/history.ts). */
  manualFields: GameField[];
  protocolManual: boolean;
  /** Id of the journal row of the last whole protocol replacement; null — never replaced. */
  protocolVersion: number | null;
  /** The basis of a write: the last journal row of the game and its parts. */
  lastAuditId: number | null;
};

export type ProposalStatus = "open" | "applied" | "rejected" | "outdated";
export type StoredProposal = {
  id: number; sourceId: number; gameId: number | null; kind: ProposalKind; subjectKey: string;
  status: ProposalStatus; before: unknown; after: unknown;
  /** For an applied "who is it?" / "which side?" question: the player (or staff member) the admin picked. */
  answerPersonId: number | null;
  /** For an applied "which side?" question: the side the admin picked. */
  answerSide: Side | null;
};

export type EntryRosterState = RosterRowState & { manualFields: ("number" | "position")[]; lastAuditId: number | null };

export type SyncSnapshot = {
  /** Every connection of the championships the run touches, enabled or not. */
  connections: Connection[];
  entries: { id: number; championshipId: number; name: string; aliases: Alias[] }[];
  opponents: {
    id: number; sportId: number; name: string; aliases: Alias[]; logoPhotoId: number | null;
    logoUrl: string | null; logoManual: boolean;
  }[];
  venues: { id: number; name: string; aliases: Alias[] }[];
  players: (MatchablePlayer & { externalIds: ExternalId[] })[];
  staff: { id: number; name: string; nameVariants: string[]; externalIds: ExternalId[] }[];
  entryRosters: Map<number, EntryRosterState[]>;
  /** Games linked to the run's connections, plus games of the same dates without links (manual ones). */
  games: KnownGame[];
  /** Open and rejected proposals of these connections, their applied "same time" ones; applied "who is it?" answers of these games. */
  proposals: StoredProposal[];
  /** Games the admin deleted that the sync must not create again, as "<source type>|<number>" (sync_ignored_games). */
  ignoredNumbers: ReadonlySet<string>;
};

// ---------------------------------------------------------------------------
// Matching and grouping
// ---------------------------------------------------------------------------

export type SideRef = { kind: "entry"; entryId: number } | { kind: "opponent"; opponentId: number };
export type SideMatch =
  | SideRef
  | { kind: "unknown" }
  | { kind: "conflict"; byName: SideRef; byNumber: SideRef }
  | { kind: "looksLikeUs" };

/** How each connection of the run fared, as the plan needs it. */
export type ReadState =
  | { state: "read"; list: "full" | "partial" }
  | { state: "error" }
  | { state: "notInRun" };

/** A roster row read in this run for one entry, before or after matching. */
export type RunRosterRow = {
  sourceId: number; row: ObservedRosterRow;
  /** Picked on a reliable sign (number or name + exact date); null — still a question. */
  playerId: number | null;
};

/** What the run read beyond the games themselves; shared by every group of one run. */
export type RunContext = {
  states: ReadonlyMap<number, ReadState>;
  /** Roster rows read in this run, by entry. */
  rosterRows: ReadonlyMap<number, RunRosterRow[]>;
  /**
   * Entries whose roster page was read whole in this run → the players that page lists (rows picked in this run). Only
   * they may be picked in a protocol by the name alone; a player of the entry the page does not list may be a guest.
   */
  rosterListed: ReadonlyMap<number, ReadonlySet<number>>;
  /** Every game number in each connection's raw list, recognised as ours or not: a game with one of them is not "missing". */
  rawNumbers: ReadonlyMap<number, ReadonlySet<string>>;
};

/** One observation of a game with its sides already matched. */
/**
 * One observation of a game with its sides already matched. `flipped`: the source lists the stored game's sides the
 * other way round; `game` and `sides` are already turned to the stored orientation (score, shootout and protocol sides
 * swapped), so everything after grouping sees the game as stored.
 */
export type Observation = { game: ObservedGame; sides: [SideMatch, SideMatch]; flipped?: true };

export type GameGroup = {
  key: string;
  gameId: number | null;
  observations: Observation[];
  sides: [SideMatch, SideMatch];
  /** "Connections of the game": enabled ones with a link to it plus those that observed it in this read. */
  connections: number[];
  question?: "sameTime" | "sameGame";
  /** For "sameGame": the known games it may be. */
  candidateGameIds?: number[];
  /**
   * Candidates stored with home and away the other way round than the observation shows. Answering "yes, it is this
   * game" must turn the observation (score, shootout, protocol sides) before writing anything into that game.
   */
  reversedCandidateIds?: number[];
  /** Connections that may well have seen this game (its number is in their raw list, or it is a candidate of their question): never "missing" for them. */
  maybeSeenBy?: number[];
  context: RunContext;
};

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

export const PROPOSAL_KINDS = [
  "manual_differs", "late_change", "sources_disagree", "protocol_changed", "game_missing",
  "unknown_opponent", "looks_like_us", "id_conflict", "unknown_venue", "our_team_unknown",
  "unknown_person", "side_unknown", "roster_missing", "same_game",
  "no_time", "no_venue", "new_game_variant", "same_time", "logo_manual", "reread",
] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

/**
 * A key that names a game which does not exist yet: the write fills in the id after creating the game, in the same
 * transaction (keys.ts renders it).
 */
export type NewGameKey =
  | { kind: "field"; field: string }
  | { kind: "who"; occurrence: Occurrence }
  | { kind: "side"; occurrence: Occurrence };

/** One row's place in a protocol version (see keys.ts). */
export type Occurrence = {
  rowKind: "event" | "lineup" | "staff"; role: "main" | "second"; side: Side | null; hash: string; n: number;
  /** How many rows of this content the version has (not part of the key); absent in questions stored before it was. */
  of?: number;
  /**
   * Rows of this content the source itself told who they are when the question was asked: occurrence number → person
   * (not part of the key).
   */
  named?: Record<string, number>;
};

export type ProposalDraft = {
  sourceId: number; gameId: number | null; kind: ProposalKind;
  /** Empty while `newGameKey` is set: the key is rendered once the game has an id. */
  subjectKey: string;
  newGameKey?: NewGameKey;
  message: string; before: unknown; after: unknown;
  /** The draft refers to the protocol this decision writes: the write puts the new version into `before.version`. */
  versionFromWrite?: true;
};
export type ProposalRef = { sourceId: number; subjectKey: string; kind: ProposalKind };

export type GameValues = Omit<GameRow, "id" | "createdAt">;
export type GameWrite =
  | { kind: "create"; values: GameValues }
  | { kind: "update"; fields: Partial<GameValues> }
  | { kind: "linkAdd"; sourceId: number; externalId: string | null; url: string | null }
  /** Marks the link as seen (`last_seen_at`) and refreshes its protocol address. */
  | { kind: "linkSeen"; sourceId: number; url: string | null }
  /** The connection's link had no game number and the source now gives one: the number is filled in. */
  | { kind: "linkNumber"; sourceId: number; externalId: string }
  | { kind: "replaceProtocol"; protocol: ProtocolRows };

/**
 * An opponent's logo from the LFF list, written on its own (not with a game, so a replanned game cannot lose it): a
 * `photos` row with the external address and `opponents.logo_photo_id`, from the sync of `sourceId`. The write checks
 * its basis: the opponent's logo address is still `before` and was not set by the admin since the snapshot.
 */
export type LogoWrite = { opponentId: number; sourceId: number; url: string; before: { logoUrl: string | null; logoPhotoId: number | null } };

export type GameBasis =
  | { kind: "known"; gameId: number; values: Partial<GameRow>; lastAuditId: number | null; sourceIds: number[] }
  | {
    kind: "new"; sourceIds: number[];
    /** Must still not be linked to any game. */
    links: { sourceId: number; externalId: string }[];
    /** No game of this date with these sides may have appeared. */
    date: IsoDate; sides: [SideRef, SideRef];
  };

export type GameDecision = {
  groupKey: string; gameId: number | null;
  /** The smallest id among the connections whose data is written. */
  actorSourceId: number;
  basis: GameBasis;
  writes: GameWrite[];
  proposals: ProposalDraft[];
  /** Open proposals that are still right but not re-drafted: only `last_seen_at` moves. */
  seen: ProposalRef[];
  /** Open proposals made pointless by this decision (the source now agrees, the protocol was replaced). */
  close: ProposalRef[];
  /** Open proposals this decision carried out ("read again": the protocol was read and decided on): closed as applied. */
  applied?: ProposalRef[];
  /** Open "read again" proposals past their time (solve/protocol.ts REREAD_EXPIRY_DAYS): closed as outdated with a note. */
  expired?: ProposalRef[];
};

export type RosterWrite =
  | { kind: "rosterAdd"; playerId: number; position: string | null }
  | { kind: "rosterUpdate"; rowId: number; position: string }
  | { kind: "playerAlias"; playerId: number; sourceType: SourceType; value: string };
export type RosterDecision = {
  entryId: number; sourceId: number;
  /** Per existing roster row the decision relied on. */
  basis: { rowId: number; values: { number: number | null; position: string | null }; lastAuditId: number | null }[];
  writes: RosterWrite[];
  proposals: ProposalDraft[];
};

/** What may be closed as 'outdated' when not confirmed in this run (keys.ts `sweepScopeOf`). */
export type SweepScope = { kind: "list" } | { kind: "protocol"; gameId: number } | { kind: "roster"; entryId: number };

export type RunPlan = {
  games: GameDecision[];
  rosters: RosterDecision[];
  /** Opponent, venue, "is it our entry?", "which team is ours" (Viola). */
  identity: ProposalDraft[];
  sweep: { sourceId: number; scopes: SweepScope[] }[];
  logos: LogoWrite[];
  /** The groups the game decisions were made from (by `groupKey`), and how the plan took each connection's read. */
  groups: GameGroup[];
  states: ReadonlyMap<number, ReadState>;
};

export type { PersonCandidate };
