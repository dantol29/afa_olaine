// Invented club data on schema 1.0.0 for tests, and the data `npm run local:setup` seeds a new local database with
// (scripts/local/seed.mjs).
// Every name here is made up. It holds the cases the site must get right:
// - two of our entries in one championship, which also play each other;
// - teams with the same name in football and futsal;
// - two players with the same name, told apart by birthdate;
// - one photo used by a player and by an article gallery;
// - two goals without a minute.
// Only the schema and drizzle are imported, so a seed script can use it outside the test runner.

import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

const CREATED_AT = Date.UTC(2026, 0, 1);

type Database = LibSQLDatabase<typeof schema>;

/** Fills an empty schema 1.0.0 database (foreign key order) and returns the ids tests refer to. */
export async function insertDataset(db: Database) {
  const one = async <Row>(rows: Promise<Row[]>) => (await rows)[0];
  const at = { createdAt: CREATED_AT };

  const sharedPhoto = await one(db.insert(schema.photos).values({ url: "/uploads/players/paraugs-a.png", width: 600, height: 800, ...at }).returning());
  const coverPhoto = await one(db.insert(schema.photos).values({ url: "/uploads/news/sezonas-sakums.jpg", width: 1600, height: 900, ...at }).returning());
  const partnerLogo = await one(db.insert(schema.photos).values({ url: "https://example.com/logo.png", width: 300, height: 120, ...at }).returning());
  const leagueLogo = await one(db.insert(schema.photos).values({ url: "/uploads/leagues/parauga-liga.png", width: 200, height: 200, ...at }).returning());

  const football = await one(db.insert(schema.sports).values({ key: "football", name: "Futbols", ...at }).returning());
  const futsal = await one(db.insert(schema.sports).values({ key: "futsal", name: "Futzāls", description: "<p>Futzāls ziemā.</p>", ...at }).returning());
  const footballSeason = await one(db.insert(schema.seasons).values({ sportId: football.id, name: "2026", sortOrder: 2026, ...at }).returning());
  const futsalSeason = await one(db.insert(schema.seasons).values({ sportId: futsal.id, name: "2026/27", ...at }).returning());

  const mainTeam = await one(db.insert(schema.teams).values({ sportId: football.id, name: "Pamatsastāvs", gender: "male", sort: 0, ...at }).returning());
  const footballU15 = await one(db.insert(schema.teams).values({ sportId: football.id, name: "U15", gender: "male", sort: 1, ...at }).returning());
  const futsalU15 = await one(db.insert(schema.teams).values({ sportId: futsal.id, name: "U15", gender: "mixed", sort: 0, ...at }).returning());
  await db.update(schema.sports).set({ mainTeamId: mainTeam.id, currentSeasonId: footballSeason.id }).where(eq(schema.sports.id, football.id));
  await db.update(schema.sports).set({ mainTeamId: futsalU15.id, currentSeasonId: futsalSeason.id }).where(eq(schema.sports.id, futsal.id));

  const player = (name: string, birthdate: string, values: Partial<typeof schema.players.$inferInsert> = {}) =>
    one(db.insert(schema.players).values({ name, birthdate, status: "active", isVisible: true, ...at, ...values }).returning());
  const namesakeOlder = await player("Pēteris Paraugs", "2011-03-14", { photoId: sharedPhoto.id, number: 9, position: "Uzbrucējs", adminNote: "vecākais" });
  const namesakeYounger = await player("Pēteris Paraugs", "2012-08-02", { number: 4, position: "Aizsargs", adminNote: "jaunākais" });
  const goalkeeper = await player("Kārlis Izdomātais", "2011-11-30", { number: 1, position: "Vārtsargs" });
  const senior = await player("Mārtiņš Testiņš", "1998-05-21", { number: 10, position: "Pussargs" });

  const roster = (playerRow: { id: number }, team: { id: number }, season: { id: number }, number: number | null) =>
    db.insert(schema.teamRosters).values({ playerId: playerRow.id, teamId: team.id, seasonId: season.id, number, ...at });
  await roster(namesakeOlder, footballU15, footballSeason, 9);
  await roster(namesakeYounger, footballU15, footballSeason, 4);
  await roster(goalkeeper, footballU15, footballSeason, 1);
  await roster(namesakeOlder, futsalU15, futsalSeason, 7);
  await roster(senior, mainTeam, footballSeason, 10);

  const headCoach = await one(db.insert(schema.staffRoles).values({ name: "Galvenais treneris", sortOrder: 1, ...at }).returning());
  const coach = await one(db.insert(schema.staff).values({ name: "Andris Trenerītis", description: "<p>UEFA C licence</p>", status: "active", isVisible: true, ...at }).returning());
  await db.insert(schema.staffPositions).values([
    { staffId: coach.id, roleId: headCoach.id, teamId: footballU15.id, ...at },
    { staffId: coach.id, roleId: headCoach.id, teamId: futsalU15.id, ...at },
  ]);

  const league = await one(db.insert(schema.championships).values({ seasonId: footballSeason.id, name: "Parauga līga U15", logoPhotoId: leagueLogo.id, playersPerSide: 11, periods: 2, periodMinutes: 35, sortOrder: 1, ...at }).returning());
  const firstEntry = await one(db.insert(schema.entries).values({ championshipId: league.id, name: "AFA Olaine", ...at }).returning());
  const secondEntry = await one(db.insert(schema.entries).values({ championshipId: league.id, name: "AFA Olaine-2", ...at }).returning());
  await db.insert(schema.entryTeams).values([{ entryId: firstEntry.id, teamId: footballU15.id }, { entryId: secondEntry.id, teamId: footballU15.id }]);
  await db.insert(schema.entryRosters).values([
    { entryId: firstEntry.id, playerId: namesakeOlder.id, number: 9, ...at },
    { entryId: firstEntry.id, playerId: goalkeeper.id, number: 1, ...at },
    { entryId: secondEntry.id, playerId: namesakeYounger.id, number: 4, ...at },
  ]);

  const opponent = await one(db.insert(schema.opponents).values({ sportId: football.id, name: "FK Paraugciems", ...at }).returning());
  const stadium = await one(db.insert(schema.venues).values({ name: "Olaines pilsētas stadions", address: "Parauga iela 1, Olaine", ...at }).returning());

  // Two goals with no minute: the protocol gave none, so the site must not invent an order or a minute.
  const homeWin = await one(db.insert(schema.games).values({ homeEntryId: firstEntry.id, awayOpponentId: opponent.id, venueId: stadium.id, date: "2026-05-09", startTime: "11:00", homeScore: 2, awayScore: 0, round: "3. kārta", ...at }).returning());
  await db.insert(schema.gameLineups).values([
    { gameId: homeWin.id, side: "home", playerId: namesakeOlder.id, number: 9, isStarter: true, ...at },
    { gameId: homeWin.id, side: "home", playerId: goalkeeper.id, number: 1, isStarter: true, isGoalkeeper: true, ...at },
  ]);
  await db.insert(schema.gameEvents).values([
    { gameId: homeWin.id, kind: "goal", side: "home", playerId: namesakeOlder.id, minute: null, ...at },
    { gameId: homeWin.id, kind: "goal", side: "home", playerId: namesakeOlder.id, minute: null, ...at },
  ]);
  const derby = await one(db.insert(schema.games).values({ homeEntryId: firstEntry.id, awayEntryId: secondEntry.id, venueId: stadium.id, date: "2026-06-13", startTime: "10:00", round: "6. kārta", ...at }).returning());

  const article = await one(db.insert(schema.articles).values({ slug: "sezonas-sakums", title: "Sezonas sākums", excerpt: "U15 uzvar pirmajā spēlē.", date: "2026-05-10", category: "Spēles", photoId: coverPhoto.id, authorStaffId: coach.id, body: "<p>Divi vārti.</p>", ...at }).returning());
  await db.insert(schema.articleTeams).values({ articleId: article.id, teamId: footballU15.id });
  await db.insert(schema.articlePhotos).values({ articleId: article.id, photoId: sharedPhoto.id, position: 0, alt: "Pēteris Paraugs", ...at });

  await db.insert(schema.partners).values({ name: "Parauga partneris", photoId: partnerLogo.id, websiteUrl: "https://example.com", ...at });
  await db.insert(schema.siteSettings).values({
    id: 1, legalName: "Biedrība Parauga klubs", legalAddress: "Parauga iela 1, Olaine", regNr: "40000000000", bankName: "Parauga banka",
    bankAccount: "LV00PARA0000000000000", bankCode: "PARALV22", stadiumAddress: "Parauga iela 1, Olaine", phone: "+371 20000000",
    email: "info@example.com", updatedAt: CREATED_AT,
  });

  return {
    photos: { shared: sharedPhoto.id, cover: coverPhoto.id, partnerLogo: partnerLogo.id, leagueLogo: leagueLogo.id },
    sports: { football: football.id, futsal: futsal.id },
    seasons: { football: footballSeason.id, futsal: futsalSeason.id },
    teams: { main: mainTeam.id, footballU15: footballU15.id, futsalU15: futsalU15.id },
    players: { namesakeOlder: namesakeOlder.id, namesakeYounger: namesakeYounger.id, goalkeeper: goalkeeper.id, senior: senior.id },
    staff: { coach: coach.id }, roles: { headCoach: headCoach.id },
    championships: { league: league.id }, entries: { first: firstEntry.id, second: secondEntry.id },
    opponents: { paraugciems: opponent.id }, venues: { stadium: stadium.id },
    games: { homeWin: homeWin.id, derby: derby.id }, articles: { seasonStart: article.id },
  };
}

export type Dataset = Awaited<ReturnType<typeof insertDataset>>;
