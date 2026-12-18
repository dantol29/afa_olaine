// A database for the sync pipeline tests: the invented dataset plus one championship with two of our entries (Black and
// Orange), their LFF connections, opponents, a venue and players with their LFF numbers. Every name is made up. The
// numbers of clubs and stages are the ones of test/sync-builders.ts, so the pages of test/sync-pages.ts fit.
import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { BLACK, lffTeamUrl, OPPONENT, ORANGE, OTHER_OPPONENT, VENUE } from "./sync-builders";
import type { PageClub } from "./sync-pages";
import type { Dataset } from "./dataset";

const DAY = 24 * 60 * 60 * 1000;
const at = { createdAt: Date.UTC(2026, 0, 1) };

type Database = Parameters<typeof import("./dataset").insertDataset>[0];

export const CLUBS = {
  black: { name: "AFA Parauga Black", clubId: BLACK.clubId } satisfies PageClub,
  orange: { name: "AFA Parauga Orange", clubId: ORANGE.clubId } satisfies PageClub,
  opponent: { name: OPPONENT.name, clubId: OPPONENT.clubId } satisfies PageClub,
  otherOpponent: { name: OTHER_OPPONENT.name, clubId: OTHER_OPPONENT.clubId } satisfies PageClub,
};
export const CID = BLACK.cid;
export const BLACK_TEAM_URL = lffTeamUrl(BLACK.clubId, BLACK.cid);
export const ORANGE_TEAM_URL = lffTeamUrl(ORANGE.clubId, ORANGE.cid);

/** Players with their numbers on LFF (`/speletaji/…-<id>/`). */
export const PEOPLE = {
  striker: { name: "Jānis Paraugs", lffId: "70001", birthdate: "2011-04-02" },
  midfielder: { name: "Kārlis Piemērs", lffId: "70002", birthdate: "2011-07-19" },
  orangePlayer: { name: "Ojārs Oranžais", lffId: "70003", birthdate: "2012-01-11" },
} as const;

/** `realClock`: the test's games are dated from the real clock, so the football season is named by years around today.
 *  `orangeFirst`: Orange's connection gets the smaller id, so it is read first (the queue goes by connection id). */
export async function insertSyncData(db: Database, data: Dataset, options: { orangeFirst?: boolean; realClock?: boolean } = {}) {
  const one = async <Row>(rows: Promise<Row[]>) => (await rows)[0];
  if (options.realClock) {
    // Games placed by the real clock (yesterday, in two weeks) must stay inside the season's years whatever the date
    // of the run: a season named by a fixed year would warn "year does not match the season" across New Year.
    const startYear = new Date(Date.now() - DAY).getUTCFullYear();
    await db.update(schema.seasons).set({ name: `${startYear}/${startYear + 1}` }).where(eq(schema.seasons.id, data.seasons.football));
  }
  const championship = await one(db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Parauga līga 2026 1. posms", ...at }).returning());
  const black = await one(db.insert(schema.entries).values({ championshipId: championship.id, name: CLUBS.black.name, ...at }).returning());
  const orange = await one(db.insert(schema.entries).values({ championshipId: championship.id, name: CLUBS.orange.name, ...at }).returning());
  const source = (entryId: number) => one(db.insert(schema.sources).values({ entryId, type: "lff", isEnabled: true, isScheduled: true, ...at }).returning());
  const [blackSource, orangeSource] = options.orangeFirst
    ? await (async () => { const first = await source(orange.id); return [await source(black.id), first]; })()
    : [await source(black.id), await source(orange.id)];
  await db.insert(schema.sourceLinks).values([
    { sourceId: blackSource.id, name: "team", url: BLACK_TEAM_URL, ...at },
    { sourceId: orangeSource.id, name: "team", url: ORANGE_TEAM_URL, ...at },
  ]);
  const opponent = await one(db.insert(schema.opponents).values({ sportId: data.sports.football, name: OPPONENT.name, ...at }).returning());
  const otherOpponent = await one(db.insert(schema.opponents).values({ sportId: data.sports.football, name: OTHER_OPPONENT.name, ...at }).returning());
  const venue = await one(db.insert(schema.venues).values({ name: VENUE.name, ...at }).returning());

  const player = async (person: { name: string; lffId: string; birthdate: string }) => {
    const row = await one(db.insert(schema.players).values({ name: person.name, birthdate: person.birthdate, status: "active", isVisible: true, ...at }).returning());
    await db.insert(schema.playerAliases).values({ ownerId: row.id, kind: "external_id", sourceType: "lff", value: person.lffId, ...at });
    return row.id;
  };
  const striker = await player(PEOPLE.striker);
  const midfielder = await player(PEOPLE.midfielder);
  const orangePlayer = await player(PEOPLE.orangePlayer);
  await db.insert(schema.entryRosters).values([
    { entryId: black.id, playerId: striker, ...at },
    { entryId: black.id, playerId: midfielder, ...at },
    { entryId: orange.id, playerId: orangePlayer, ...at },
  ]);
  return {
    championship: championship.id, entries: { black: black.id, orange: orange.id },
    sources: { black: blackSource.id, orange: orangeSource.id },
    opponents: { main: opponent.id, other: otherOpponent.id }, venue: venue.id,
    players: { striker, midfielder, orangePlayer },
  };
}

export type SyncData = Awaited<ReturnType<typeof insertSyncData>>;
