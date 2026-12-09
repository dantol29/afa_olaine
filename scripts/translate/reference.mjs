// The reference the translation is reconciled against (technical plan 4.1а "Сверка", product plan §8): what the old
// database says, read with its own queries and parsers. It shares no code with the translation, so a mistake there
// cannot repeat itself here.
//
// Records are described by what survives the translation, not by numbers that change: players, teams and coaches by
// name with their old number only as a label; articles, events, club pages, partners and polls keep their numbers.
// Dates of birth are given as the expected 'YYYY-MM-DD'. Values the translation cannot carry over unchanged (an
// unreadable date, a dropped or shortened gallery element, an unreadable gallery) are listed for the owner.

import { createHash } from "node:crypto";

/** Tables whose numbers are part of public addresses or must not be reused: their counters must survive. */
export const KEPT_COUNTERS = Object.freeze(["articles", "events", "club_pages", "partners", "polls"]);
/** Limits of a club page gallery in the old site (src/lib/club-page-media.ts at the time of the snapshot). */
const PAGE_ELEMENTS = 6;
const ALT_LENGTH = 200;
const CAPTION_LENGTH = 240;
const LABEL_LENGTH = 80;

function textHash(text) {
  return text === null || text === undefined ? null : createHash("sha256").update(String(text)).digest("hex");
}

function lines(text) {
  return (text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
}

/** 'DD.MM.YYYY.' (the old admin's format, final dot optional) as 'YYYY-MM-DD'; null when it is no real date. */
export function isoBirthdate(raw) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})\.?$/.exec((raw ?? "").trim());
  if (!match) return null;
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const valid = date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
  return valid ? `${year}-${month}-${day}` : null;
}

/** A link the old club page accepted (isPageLink in src/lib/club-page-media.ts), restated here on purpose. */
function isPageLink(value) {
  if (typeof value !== "string" || !value || value.length > 1000 || /[\\\s\u0000-\u001f\u007f]/.test(value)) return false;
  if (/^(\/(?!\/)|#)/.test(value)) return true;
  try {
    return ["https:", "http:", "mailto:", "tel:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function isPhotoAddress(value) {
  return isPageLink(value) && /^(\/(?!\/)|https?:\/\/)/i.test(value);
}

/** Like the old site: unreadable elements are dropped first, then only the first six readable ones are kept. */
function keepFirstSix(elements, isReadable, note, what) {
  let readable = 0;
  return elements.map((element) => {
    if (!isReadable(element)) {
      note(element, `not a valid ${what}`);
      return { ...element, kept: false };
    }
    readable += 1;
    if (readable > PAGE_ELEMENTS) note(element, `more than six ${what}s`);
    return { ...element, kept: readable <= PAGE_ELEMENTS };
  });
}

/** Every element of an old club page's media, by position, with what the new page keeps of it. */
function readPageMedia(raw, page, unrecognised) {
  if (!raw?.trim()) return { format: "empty", layout: null, photos: [], actions: [] };
  const note = (element, reason) => unrecognised.push({ where: `club page ${page.id} ${element}`, reason });
  const notePhoto = (photo, reason) => note(`photo ${photo.position + 1}`, reason);
  const noteButton = (action, reason) => note(`button ${action.position + 1}`, reason);
  if (!raw.trim().startsWith("{")) {
    const photos = keepFirstSix(lines(raw).map((src, position) => ({ position, src, alt: "", caption: "" })), (photo) => isPhotoAddress(photo.src), notePhoto, "photo");
    return { format: "lines", layout: "sidebar", photos, actions: [] };
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    note("media", "unreadable JSON");
    return { format: "unreadable", layout: null, photos: [], actions: [] };
  }
  if (data?.version !== 1 || !Array.isArray(data.photos) || !Array.isArray(data.actions)) {
    note("media", "not version 1 with photos and actions");
    return { format: "unreadable", layout: null, photos: [], actions: [] };
  }
  const photos = keepFirstSix(data.photos.map((item, position) => {
    const photo = item && typeof item === "object" ? item : {};
    return {
      position, src: typeof photo.src === "string" ? photo.src : null,
      alt: typeof photo.alt === "string" ? photo.alt : "", caption: typeof photo.caption === "string" ? photo.caption : "",
    };
  }), (photo) => isPhotoAddress(photo.src), notePhoto, "photo").map((photo) => {
    if (photo.kept && (photo.alt.length > ALT_LENGTH || photo.caption.length > CAPTION_LENGTH)) notePhoto(photo, "alt or caption longer than allowed, shortened");
    return { ...photo, alt: photo.alt.slice(0, ALT_LENGTH), caption: photo.caption.slice(0, CAPTION_LENGTH) };
  });
  const actions = keepFirstSix(data.actions.map((item, position) => {
    const action = item && typeof item === "object" ? item : {};
    return {
      position, label: typeof action.label === "string" ? action.label.trim() : "", href: typeof action.href === "string" ? action.href.trim() : "",
      style: action.style === "outline" ? "outline" : "primary", newTab: action.newTab === true,
    };
  }), (action) => action.label.length > 0 && action.label.length <= LABEL_LENGTH && isPageLink(action.href), noteButton, "button");
  return { format: "json", layout: data.layout === "sidebar" ? "sidebar" : "gallery", photos, actions };
}

/** The reference for one old database (schema 0.1.5 with the futsal column). Reads only. */
export function buildReference(database) {
  const all = (sql, ...values) => database.prepare(sql).all(...values);
  const unrecognised = [];
  const teamName = new Map(all("SELECT id, name FROM teams").map((team) => [team.id, team.name]));
  // Links to teams are described by name, so two teams with one name would merge here unnoticed.
  for (const { name } of all("SELECT name FROM teams GROUP BY name HAVING COUNT(*) > 1")) {
    unrecognised.push({ where: `team ${name}`, reason: "two or more teams have this name" });
  }
  const namesOf = (rows, key) => rows.map((row) => teamName.get(row[key])).sort();

  const teams = all("SELECT id, name, is_futsal, sort, group_photo_url FROM teams ORDER BY id").map((team) => ({
    oldId: team.id, name: team.name, sport: team.is_futsal ? "futsal" : "football", sort: team.sort, groupPhoto: team.group_photo_url,
  }));

  const players = all("SELECT * FROM players ORDER BY id").map((player) => {
    const birthdate = isoBirthdate(player.birthdate);
    if (!birthdate) unrecognised.push({ where: `player ${player.id} ${player.name}`, reason: `date of birth "${player.birthdate}" is not DD.MM.YYYY.` });
    return {
      oldId: player.id, name: player.name, birthdate, nationality: player.nationality, number: player.number, position: player.position,
      photo: player.photo_url, teams: namesOf(all("SELECT team_id FROM player_teams WHERE player_id = ?", player.id), "team_id"),
    };
  });

  const coachName = new Map();
  const coaches = all("SELECT * FROM coaches ORDER BY id").map((coach) => {
    coachName.set(coach.id, coach.name);
    return {
      oldId: coach.id, name: coach.name, position: coach.position, license: coach.license, authority: coach.authority, photo: coach.photo_url,
      teams: namesOf(all("SELECT team_id FROM coach_teams WHERE coach_id = ?", coach.id), "team_id"),
    };
  });

  const articles = all("SELECT * FROM articles ORDER BY id").map((article) => ({
    id: article.id, slug: article.slug, title: article.title, date: article.date, category: article.category, excerpt: article.excerpt,
    team: article.team_id === null ? null : teamName.get(article.team_id), author: article.author_coach_id === null ? null : coachName.get(article.author_coach_id),
    cover: article.image, gallery: lines(article.highlights), body: textHash(article.body),
  }));

  const events = all("SELECT * FROM events ORDER BY id").map((event) => ({
    id: event.id, title: event.title, date: event.date, startTime: event.start_time, endDate: event.end_date, endTime: event.end_time,
    venue: event.location, notes: event.notes, description: textHash(event.description), cover: event.image, gallery: lines(event.gallery),
    teams: namesOf(all("SELECT team_id FROM event_teams WHERE event_id = ?", event.id), "team_id"),
  }));

  const clubPages = all("SELECT * FROM club_pages ORDER BY id").map((page) => ({
    id: page.id, slug: page.slug, title: page.title, description: page.description, published: Boolean(page.is_published),
    order: page.display_order, updatedAt: page.updated_at, body: textHash(page.body), media: readPageMedia(page.images, page, unrecognised),
  }));

  const partners = all("SELECT * FROM partners ORDER BY id").map((partner) => ({
    id: partner.id, name: partner.name, website: partner.website_url, logo: partner.logo_url, size: partner.size,
    width: partner.logo_width, height: partner.logo_height, needsWhite: Boolean(partner.needs_white),
  }));

  const [settingsRow] = all("SELECT * FROM site_settings ORDER BY id LIMIT 1");
  // Home photos move to their own table and the futsal text to the sport; every other setting, updated_at included, stays.
  const settingsValues = Object.fromEntries(Object.entries(settingsRow ?? {})
    .filter(([column]) => !["id", "sakumlapas_atteli", "futsal_description"].includes(column)));
  const settings = { values: settingsValues, homePhotos: lines(settingsRow?.sakumlapas_atteli), futsalDescription: settingsRow?.futsal_description ?? null };

  const emblems = all("SELECT id, label, logo_url FROM league_sources WHERE logo_url IS NOT NULL AND logo_url <> '' ORDER BY id")
    .map((league) => ({ league: league.label, photo: league.logo_url }));

  const venues = [...new Set([
    ...all("SELECT name FROM training_locations").map((row) => row.name),
    ...all("SELECT location FROM events").map((row) => row.location),
  ].filter((name) => typeof name === "string" && name.trim() !== ""))].sort();

  // Every use of a photo address, with its owner. The same address used twice is one photo, used twice.
  const uses = [
    ...teams.filter((team) => team.groupPhoto).map((team) => [`team ${team.name}`, team.groupPhoto]),
    ...players.filter((player) => player.photo).map((player) => [`player ${player.oldId} ${player.name}`, player.photo]),
    ...coaches.filter((coach) => coach.photo).map((coach) => [`coach ${coach.name}`, coach.photo]),
    ...articles.flatMap((article) => [[`article ${article.id} cover`, article.cover], ...article.gallery.map((src, index) => [`article ${article.id} gallery ${index + 1}`, src])]),
    ...events.flatMap((event) => [...(event.cover ? [[`event ${event.id} cover`, event.cover]] : []), ...event.gallery.map((src, index) => [`event ${event.id} gallery ${index + 1}`, src])]),
    ...clubPages.flatMap((page) => page.media.photos.filter((photo) => photo.kept).map((photo) => [`club page ${page.id} photo ${photo.position + 1}`, photo.src])),
    ...partners.filter((partner) => partner.logo).map((partner) => [`partner ${partner.name}`, partner.logo]),
    ...settings.homePhotos.map((src, index) => [`home photo ${index + 1}`, src]),
    ...emblems.map((emblem) => [`emblem of ${emblem.league}`, emblem.photo]),
  ].filter(([, src]) => typeof src === "string" && src.trim() !== "");
  const photos = {
    addresses: [...new Set(uses.map(([, src]) => src))].sort(),
    uses: uses.length,
    owners: uses.map(([owner, src]) => ({ owner, src })),
  };

  const sequence = new Map(all("SELECT name, seq FROM sqlite_sequence").map((row) => [row.name, row.seq]));
  const counters = Object.fromEntries(KEPT_COUNTERS.map((table) => {
    const highest = all(`SELECT MAX(id) AS id FROM ${table}`)[0].id ?? 0;
    return [table, Math.max(sequence.get(table) ?? 0, highest)];
  }));

  const polls = { polls: all("SELECT * FROM polls ORDER BY id"), options: all("SELECT * FROM poll_options ORDER BY id") };

  const notCarried = {
    games: all("SELECT COUNT(*) AS n FROM games")[0].n,
    manualGames: all("SELECT id, date, start_time AS startTime, home_team AS home, away_team AS away, home_score AS homeScore, away_score AS awayScore, location FROM games WHERE source = 'manual' ORDER BY date, id"),
    leagues: all("SELECT COUNT(*) AS n FROM league_sources")[0].n,
    opponentLogos: all("SELECT COUNT(*) AS n FROM club_logos")[0].n,
    trainings: all("SELECT COUNT(*) AS n FROM trainings")[0].n,
  };

  return { teams, players, coaches, articles, events, clubPages, partners, settings, emblems, venues, polls, photos, counters, notCarried, unrecognised };
}

/** The reference in a few numbers, for the command's report. */
export function summariseReference(reference) {
  return {
    teams: reference.teams.length, players: reference.players.length, coaches: reference.coaches.length,
    articles: reference.articles.length, events: reference.events.length, clubPages: reference.clubPages.length,
    partners: reference.partners.length, venues: reference.venues.length, emblems: reference.emblems.length,
    polls: reference.polls.polls.length, photos: { addresses: reference.photos.addresses.length, uses: reference.photos.uses },
    counters: reference.counters, manualGames: reference.notCarried.manualGames.length, unrecognised: reference.unrecognised.length,
  };
}
