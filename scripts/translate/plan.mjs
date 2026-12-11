// Every row of the translated database, computed in memory from the old database and the owner's answers (product
// plan §8 "Переносится", technical plan 4.1а) before anything is written. Reads only.
//
// Players, teams and coaches get new numbers (main football team 1, main futsal team 2, the rest in their old
// order); articles, events, club pages, partners and polls keep theirs, because they are part of public addresses.
// Every photo address becomes one row of photos. Games, leagues, opponents' logos, trainings and the old background
// job's rows are not carried over (product plan §8 "Не переносится").

import { parseClubPageMediaStrict } from "../../src/lib/club-page-media.ts";
import { findOldLinks, findOwnerItems } from "./lists.mjs";
import { NO_MAIN_TEAM, SPORTS } from "./questions.mjs";

/** The sports of schema 1.0.0, in their fixed order; their names are what the site shows. */
export const SPORT_ROWS = Object.freeze([
  { key: "football", name: "Futbols" },
  { key: "futsal", name: "Futzāls" },
]);
export const MIGRATION_AUDIT = Object.freeze({ actor: "system", table_name: "database", record_key: "1.0.0", action: "update" });
/** Tables whose numbers survive the translation, with the counters that keep them from being reused. */
export const KEPT_NUMBERS = Object.freeze(["articles", "events", "club_pages", "partners", "polls"]);

export class PlanRefused extends Error {
  constructor(problems) {
    super(problems.join("\n"));
    this.problems = problems;
  }
}

function lines(text) {
  return (text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
}

/** The old admin's 'DD.MM.YYYY.' as 'YYYY-MM-DD'; null for anything else, including dates that do not exist. */
function birthdateOf(raw) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})\.?$/.exec((raw ?? "").trim());
  if (!match) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  // Date.parse accepts 2009-02-31 by rolling over; the round trip catches it.
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

function escapeHtml(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** The coach's licence as a paragraph of the new HTML description, e.g. "<p>Licence: UEFA A (LFF)</p>". */
export function licenceParagraph(license, authority) {
  const name = (license ?? "").trim();
  const by = (authority ?? "").trim();
  if (!name && !by) return null;
  const text = name && by ? `${name} (${by})` : name || by;
  return `<p>Licence: ${escapeHtml(text)}</p>`;
}

/** Answers by question id; findAnswerProblems has already checked that they fit. */
function answerMap(answersFile) {
  return new Map(answersFile.questions.map((question) => [question.id, question.answer]));
}

/**
 * The translation as rows per table plus the old → new number pairs. `now` stamps rows the old database has no
 * creation time for; `audit` goes into the one journal row of the migration, together with the losses, so the
 * owner's list survives even if the command's own report is lost. Throws PlanRefused when a value cannot be carried over (a date of birth that is no date, a
 * photo address schema 1.0.0 does not accept, an event without a place).
 */
export function planTranslation(database, answersFile, { now, audit = {} }) {
  const all = (sql, ...values) => database.prepare(sql).all(...values);
  const answers = answerMap(answersFile);
  const problems = [];
  // Values carried over with a loss, for the owner's list (product plan §8 "Сверка").
  const losses = [];
  const rows = {};
  const table = (name) => (rows[name] ??= []);

  // Photos: one row per distinct address, numbered in the order they are first met below.
  const photoIds = new Map();
  const photo = (url, where, size = {}) => {
    if (url === null || url === undefined || url === "") return null;
    if (!/^(\/|https:\/\/|http:\/\/)/.test(url)) {
      problems.push(`${where}: photo address "${url}" is neither a site path nor an http(s) address.`);
      return null;
    }
    let id = photoIds.get(url);
    if (id === undefined) {
      id = photoIds.size + 1;
      photoIds.set(url, id);
      table("photos").push({ id, url, width: null, height: null, created_at: now });
    }
    // A partner's logo brings its size, even when the same address was met earlier without one.
    const row = table("photos")[id - 1];
    if (row.width === null && size.width !== undefined) Object.assign(row, { width: size.width, height: size.height });
    return id;
  };

  // Sports and seasons, from the answers.
  const seasonAnswer = answers.get("seasons");
  const sportId = new Map(SPORT_ROWS.map((sport, index) => [sport.key, index + 1]));
  const seasonId = new Map();
  for (const sport of SPORTS) {
    for (const name of seasonAnswer[sport].create) {
      const id = table("seasons").length + 1;
      seasonId.set(`${sport}|${name}`, id);
      table("seasons").push({ id, sport_id: sportId.get(sport), name, sort_order: null, created_at: now });
    }
  }

  // Teams: the main team of each sport first, then the others in their old order.
  const oldTeams = all("SELECT * FROM teams ORDER BY id");
  const sportOf = (team) => (team.is_futsal ? "futsal" : "football");
  const mainOldId = Object.fromEntries(SPORTS.map((sport) => {
    const answer = answers.get(`main-team:${sport}`);
    return [sport, answer === NO_MAIN_TEAM ? null : answer];
  }));
  const ordered = [
    ...SPORTS.map((sport) => oldTeams.find((team) => team.id === mainOldId[sport])).filter(Boolean),
    ...oldTeams.filter((team) => !SPORTS.some((sport) => mainOldId[sport] === team.id)),
  ];
  const teamPairs = new Map();
  for (const team of ordered) {
    const id = teamPairs.size + 1;
    teamPairs.set(team.id, id);
    table("teams").push({
      id, sport_id: sportId.get(sportOf(team)), name: team.name, gender: answers.get(`team-gender:${team.id}`),
      group_photo_id: photo(team.group_photo_url, `team ${team.name}`), sort: team.sort, is_active: 1, created_at: team.created_at,
    });
  }
  const teamSport = new Map(oldTeams.map((team) => [team.id, sportOf(team)]));

  const [settings] = all("SELECT * FROM site_settings ORDER BY id LIMIT 1");
  for (const sport of SPORT_ROWS) {
    const description = sport.key === "futsal" && settings?.futsal_description?.trim() ? settings.futsal_description : null;
    table("sports").push({
      id: sportId.get(sport.key), key: sport.key, name: sport.name, description,
      main_team_id: mainOldId[sport.key] === null ? null : teamPairs.get(mainOldId[sport.key]),
      current_season_id: seasonId.get(`${sport.key}|${seasonAnswer[sport.key].current}`), created_at: now,
    });
  }

  // Players, and the rosters of the season the owner named for each sport.
  const playerPairs = new Map();
  const oldPlayers = all("SELECT * FROM players ORDER BY id");
  for (const player of oldPlayers) {
    const birthdate = birthdateOf(player.birthdate);
    if (!birthdate) problems.push(`player ${player.id} ${player.name}: date of birth "${player.birthdate}" is not DD.MM.YYYY.`);
    const id = playerPairs.size + 1;
    playerPairs.set(player.id, id);
    table("players").push({
      id, name: player.name, birthdate, admin_note: null, nationality: player.nationality, photo_id: photo(player.photo_url, `player ${player.id} ${player.name}`),
      number: player.number, position: player.position, status: "active", is_visible: 1, created_at: player.created_at,
    });
  }
  const playerById = new Map(oldPlayers.map((player) => [player.id, player]));
  for (const link of all("SELECT player_id, team_id FROM player_teams ORDER BY player_id, team_id")) {
    const sport = teamSport.get(link.team_id);
    const player = playerById.get(link.player_id);
    const football = sport === "football";
    table("team_rosters").push({
      id: table("team_rosters").length + 1, player_id: playerPairs.get(link.player_id), team_id: teamPairs.get(link.team_id),
      season_id: seasonId.get(`${sport}|${seasonAnswer[sport].rosters}`), number: football ? player.number : null,
      position: football ? player.position : null, photo_id: null, has_left: 0, created_at: now,
    });
  }

  // Coaches become staff; their position text becomes a role, held for each of their teams or for the whole club.
  const staffPairs = new Map();
  const roleId = new Map();
  for (const coach of all("SELECT * FROM coaches ORDER BY id")) {
    const id = staffPairs.size + 1;
    staffPairs.set(coach.id, id);
    table("staff").push({
      id, name: coach.name, birthdate: null, photo_id: photo(coach.photo_url, `coach ${coach.name}`),
      description: licenceParagraph(coach.license, coach.authority), status: "active", is_visible: 1, player_id: null, created_at: coach.created_at,
    });
    const role = coach.position;
    const teams = all("SELECT team_id FROM coach_teams WHERE coach_id = ? ORDER BY team_id", coach.id).map((link) => teamPairs.get(link.team_id));
    const wholeClub = teams.length === 0 && answers.get(`coach-without-team:${coach.id}`) === "whole-club";
    if (teams.length === 0 && !wholeClub) continue;
    if (role.trim() === "") {
      losses.push({ where: `coach ${coach.name}`, reason: "no position text, so no role: teams and whole-club positions dropped" });
      continue;
    }
    if (!roleId.has(role)) {
      roleId.set(role, roleId.size + 1);
      table("staff_roles").push({ id: roleId.get(role), name: role, sort_order: null, created_at: now });
    }
    for (const team of wholeClub ? [null] : teams) {
      table("staff_positions").push({ id: table("staff_positions").length + 1, staff_id: id, role_id: roleId.get(role), team_id: team, created_at: now });
    }
  }

  // Places: training places first, then places only events used; the same name is one place.
  const venueId = new Map();
  const venue = (name, createdAt) => {
    if (typeof name !== "string" || name.trim() === "") return null;
    if (!venueId.has(name)) {
      venueId.set(name, venueId.size + 1);
      table("venues").push({ id: venueId.get(name), name, address: null, created_at: createdAt });
    }
    return venueId.get(name);
  };
  for (const place of all("SELECT name, created_at FROM training_locations ORDER BY id")) venue(place.name, place.created_at);

  const gallery = (tableName, ownerColumn, ownerId, items, createdAt) => {
    items.forEach((item, position) => {
      table(tableName).push({
        id: table(tableName).length + 1, photo_id: item.photoId, position, alt: item.alt || null, caption: item.caption || null,
        created_at: createdAt, ...(ownerColumn ? { [ownerColumn]: ownerId } : {}),
      });
    });
  };

  for (const article of all("SELECT * FROM articles ORDER BY id")) {
    const where = `article ${article.id}`;
    const photoId = photo(article.image, `${where} cover`);
    if (photoId === null && !problems.some((problem) => problem.startsWith(`${where} cover`))) problems.push(`${where}: no cover photo.`);
    table("articles").push({
      id: article.id, slug: article.slug, title: article.title, excerpt: article.excerpt, date: article.date, category: article.category,
      photo_id: photoId,
      author_staff_id: article.author_coach_id === null ? null : staffPairs.get(article.author_coach_id), body: article.body, created_at: article.created_at,
    });
    // The old schema had one team per article.
    if (article.team_id !== null) table("article_teams").push({ article_id: article.id, team_id: teamPairs.get(article.team_id) });
    gallery("article_photos", "article_id", article.id, lines(article.highlights).map((src, index) => ({ photoId: photo(src, `${where} gallery ${index + 1}`) })), article.created_at);
  }

  for (const event of all("SELECT * FROM events ORDER BY id")) {
    const where = `event ${event.id}`;
    const venueOfEvent = venue(event.location, now);
    if (venueOfEvent === null) problems.push(`${where}: no place.`);
    table("events").push({
      id: event.id, title: event.title, date: event.date, start_time: event.start_time, end_date: event.end_date, end_time: event.end_time,
      venue_id: venueOfEvent, notes: event.notes, description: event.description, photo_id: photo(event.image, `${where} cover`), created_at: event.created_at,
    });
    gallery("event_photos", "event_id", event.id, lines(event.gallery).map((src, index) => ({ photoId: photo(src, `${where} gallery ${index + 1}`) })), event.created_at);
    for (const link of all("SELECT team_id FROM event_teams WHERE event_id = ? ORDER BY team_id", event.id)) {
      table("event_teams").push({ event_id: event.id, team_id: teamPairs.get(link.team_id) });
    }
  }

  for (const page of all("SELECT * FROM club_pages ORDER BY id")) {
    const media = parseClubPageMediaStrict(page.images);
    for (const loss of media.losses) {
      const element = loss.position === null ? loss.element : `${loss.element} ${loss.position + 1}`;
      losses.push({ where: `club page ${page.id} ${element}`, reason: loss.reason });
    }
    table("club_pages").push({
      id: page.id, title: page.title, slug: page.slug, description: page.description, body: page.body, display_order: page.display_order,
      is_published: page.is_published, layout: media.layout, created_at: page.created_at, updated_at: page.updated_at,
    });
    gallery("club_page_photos", "club_page_id", page.id,
      media.photos.map((item, index) => ({ photoId: photo(item.src, `club page ${page.id} photo ${index + 1}`), alt: item.alt, caption: item.caption })), page.created_at);
    media.actions.forEach((action, position) => {
      table("club_page_actions").push({
        id: table("club_page_actions").length + 1, club_page_id: page.id, label: action.label, href: action.href, style: action.style,
        new_tab: action.newTab ? 1 : 0, position, created_at: page.created_at,
      });
    });
  }

  for (const partner of all("SELECT * FROM partners ORDER BY id")) {
    table("partners").push({
      id: partner.id, name: partner.name, photo_id: photo(partner.logo_url, `partner ${partner.name}`, { width: partner.logo_width, height: partner.logo_height }),
      size: partner.size, needs_white: partner.needs_white, website_url: partner.website_url, created_at: partner.created_at,
    });
  }

  if (settings) {
    // Home photos move to their own table and the futsal text to the sport.
    table("site_settings").push(Object.fromEntries(Object.entries(settings).filter(([column]) => !["sakumlapas_atteli", "futsal_description"].includes(column))));
    gallery("home_photos", null, null, lines(settings.sakumlapas_atteli).map((src, index) => ({ photoId: photo(src, `home photo ${index + 1}`) })), now);
  }

  // Emblems of old leagues stay as photos without an owner; the owner attaches them to championships later.
  for (const league of all("SELECT id, label, logo_url FROM league_sources ORDER BY id")) photo(league.logo_url, `emblem of ${league.label}`);

  rows.polls = all("SELECT * FROM polls ORDER BY id");
  rows.poll_options = all("SELECT * FROM poll_options ORDER BY id");
  // The login attempt counters are not carried over: they hold visitors' addresses and expire within minutes.
  rows.admin_login_limits = [];
  const pairs = (map) => [...map.entries()];
  const numberPairs = { teams: pairs(teamPairs), players: pairs(playerPairs), coaches: pairs(staffPairs) };
  const lists = { ...findOwnerItems(database), oldLinks: findOldLinks(rows, numberPairs) };
  rows.audit_log = [{
    id: 1, created_at: now, ...MIGRATION_AUDIT, actor_source_id: null, actor_user_id: null, before_json: null,
    after_json: JSON.stringify({ schema: "1.0.0", from: "0.1.5", ...audit, pairs: numberPairs, losses, lists }),
  }];

  // Counters of tables that keep their numbers: at least the old counter, even when the last records were deleted.
  const sequence = new Map(all("SELECT name, seq FROM sqlite_sequence").map((row) => [row.name, row.seq]));
  const counters = Object.fromEntries(KEPT_NUMBERS.map((name) => [name, Math.max(sequence.get(name) ?? 0, ...(rows[name] ?? []).map((row) => row.id))]));

  if (problems.length > 0) throw new PlanRefused(problems);
  return { rows, counters, pairs: numberPairs, losses, lists };
}
