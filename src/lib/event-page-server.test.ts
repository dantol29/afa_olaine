import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { EventPageContent } from "@/components/event-page-content";
import { eventPath, eventSlug } from "@/lib/event-path";
import { loadEventByAddress, loadEventPage } from "@/lib/event-page-server";
import { eventBooking, gameBooking, venueClashes } from "@/lib/rules/warnings";
import { insertDataset, type Dataset } from "../../test/dataset";
import { applySchema, db, insertEvent, insertVenue } from "../../test/db";

// Event pages on schema 1.0.0: the venue is a record (venues), photos are rows (photos, event_photos), teams are in
// event_teams. Ids are kept by the translation, so an event id stands for an address saved before it.

const at = { createdAt: Date.UTC(2026, 0, 1) };
/** An id apart from anything else in the database, as a real one has. */
const CAMP_ID = 15;
let data: Dataset;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  const [cover] = await db.insert(schema.photos).values({ url: "/uploads/events/nometne.jpg", ...at }).returning();
  const [first, second] = await db.insert(schema.photos).values([
    { url: "/uploads/events/pirma.jpg", ...at },
    { url: "/uploads/events/otra.jpg", ...at },
  ]).returning();
  await insertEvent({
    id: CAMP_ID, title: "Ziemas nometne", date: "2025-10-14", startTime: "10:00", endTime: "16:00", venueId: data.venues.stadium,
    notes: "Tikai administratoram", description: "<p>Nometne visām komandām.</p>", photoId: cover.id,
  }, [data.teams.futsalU15, data.teams.main]);
  // Saved second, shown first.
  await db.insert(schema.eventPhotos).values([
    { eventId: CAMP_ID, photoId: second.id, position: 1, caption: "Noslēgums", ...at },
    { eventId: CAMP_ID, photoId: first.id, position: 0, alt: "Iesildīšanās", ...at },
  ]);
});

describe("old event addresses (acceptance criterion 8)", () => {
  test("an address saved before the translation, <title>-<id>, opens the same event as its current address", async () => {
    const address = eventSlug(CAMP_ID, "Ziemas nometne");
    assert.equal(address, `ziemas-nometne-${CAMP_ID}`);
    const found = await loadEventByAddress(address);
    assert.deepEqual([found?.event.id, found?.event.title, found?.isCurrentAddress], [CAMP_ID, "Ziemas nometne", true]);
  });

  test("an address with an older title, or the id alone, opens the event and moves to the current address", async () => {
    for (const address of [`vecs-nosaukums-${CAMP_ID}`, String(CAMP_ID)]) {
      const found = await loadEventByAddress(address);
      assert.equal(found?.event.id, CAMP_ID, address);
      assert.equal(found?.isCurrentAddress, false, address);
      assert.equal(eventPath(found.event.id, found.event.title), `/notikumi/ziemas-nometne-${CAMP_ID}`);
    }
  });

  test("an address without an id, or with an unknown one, opens nothing", async () => {
    assert.equal(await loadEventByAddress("ziemas-nometne"), null);
    assert.equal(await loadEventByAddress("ziemas-nometne-999"), null);
  });
});

describe("an event's page", () => {
  test("reads the venue, cover, gallery and teams from their tables, and not the admin's notes", async () => {
    const event = await loadEventPage(CAMP_ID);
    assert.ok(event);
    assert.equal(event.venueId, data.venues.stadium);
    assert.equal(event.location, "Olaines pilsētas stadions");
    assert.equal(event.image, "/uploads/events/nometne.jpg");
    assert.deepEqual(event.gallery, [
      { src: "/uploads/events/pirma.jpg", alt: "Iesildīšanās", caption: "" },
      { src: "/uploads/events/otra.jpg", alt: "", caption: "Noslēgums" },
    ]);
    // The club's team order (football's main team was added first), not the order of event_teams.
    assert.deepEqual(event.teams.map((team) => team.id), [data.teams.main, data.teams.futsalU15]);
    assert.equal("notes" in event, false);
  });

  test("an event without a photo or teams has neither", async () => {
    const plain = await insertEvent({ venueId: data.venues.stadium });
    const event = await loadEventPage(plain.id);
    assert.equal(event?.image, null);
    assert.deepEqual(event?.gallery, []);
    assert.deepEqual(event?.teams, []);
  });
});

describe("dates (required change 14)", () => {
  test("stored as 'YYYY-MM-DD' and shown in Latvian day-first form on the page", async () => {
    const [stored] = await db.select({ date: schema.events.date }).from(schema.events).where(eq(schema.events.id, CAMP_ID));
    assert.equal(stored.date, "2025-10-14");
    const event = await loadEventPage(CAMP_ID);
    assert.ok(event);
    const $ = load(renderToStaticMarkup(createElement(EventPageContent, { event })));
    const facts = $("dd").map((_, fact) => $(fact).text()).get();
    assert.ok(facts.includes("14.10.2025"), facts.join(" | "));
    assert.ok(facts.includes("10:00–16:00"));
    // The venue's name with its address under it, and the pin as the map link, named by the address.
    assert.ok(facts.includes("Olaines pilsētas stadionsParauga iela 1, Olaine"), facts.join(" | "));
    const map = $("dd a");
    assert.equal(map.attr("href"), "https://www.google.com/maps/search/?api=1&query=Parauga%20iela%201%2C%20Olaine");
    assert.equal(map.attr("aria-label"), "Atvērt Google Maps: Parauga iela 1, Olaine");
    assert.deepEqual([map.attr("target"), map.attr("rel")], ["_blank", "noopener noreferrer"]);
    assert.equal($.root().text().includes("2025-10-14"), false);
  });

  test("a multi-day event shows both days in one line", async () => {
    const event = await loadEventPage((await insertEvent({ venueId: data.venues.stadium, date: "2025-12-30", endDate: "2026-01-02", startTime: "10:00", endTime: "16:00" })).id);
    assert.ok(event);
    const $ = load(renderToStaticMarkup(createElement(EventPageContent, { event })));
    assert.ok($("dd").map((_, fact) => $(fact).text()).get().includes("30.12.2025 10:00 – 02.01.2026 16:00"));
  });
});

describe("an event at a venue without an address", () => {
  test("shows the venue's name alone, with a pin that is not a link", async () => {
    const venue = await insertVenue({ name: "Parauga zāle", address: " " });
    const event = await loadEventPage((await insertEvent({ venueId: venue.id })).id);
    assert.ok(event);
    assert.equal(event.address, null);
    const $ = load(renderToStaticMarkup(createElement(EventPageContent, { event })));
    assert.ok($("dd").map((_, fact) => $(fact).text()).get().includes("Parauga zāle"));
    assert.equal($("dl a").length, 0);
  });
});

describe("venue clashes of events (required change 12)", () => {
  test("go by the venue record: another spelling of the same venue clashes, a similar name of another venue does not", async () => {
    // The game's venue as a source spells it; it is still the stadium's record.
    await db.insert(schema.venueAliases).values({ ownerId: data.venues.stadium, kind: "name", value: "Olaine, pilsētas stadions", ...at });
    const similar = await insertVenue({ name: "Olaines pilsētas stadions 2" });
    // The dataset's game at the stadium starts 2026-05-09 11:00; both events end right before it.
    const atStadium = await insertEvent({ venueId: data.venues.stadium, date: "2026-05-09", startTime: "09:00", endTime: "10:50" });
    const nextDoor = await insertEvent({ venueId: similar.id, date: "2026-05-09", startTime: "09:00", endTime: "10:50" });
    const [game] = await db.select().from(schema.games).where(eq(schema.games.id, data.games.homeWin));
    const [league] = await db.select().from(schema.championships).where(eq(schema.championships.id, data.championships.league));
    const bookings = await Promise.all([atStadium.id, nextDoor.id].map(async (id) => {
      const page = await loadEventPage(id);
      assert.ok(page);
      return eventBooking({ ...page, id });
    }));
    const gameRow = gameBooking(game, league);
    assert.ok(gameRow);
    const clashes = venueClashes([gameRow, ...bookings]);
    assert.deepEqual(clashes.map(({ first, second }) => [first.kind, first.id, second.kind, second.id]), [["event", atStadium.id, "game", game.id]]);
  });
});
