// The reconciliation (technical plan 4.1а "Сверка"): the translated database, read with its own queries, against the
// reference taken from the old database (reference.mjs) and against the owner's answers. Shares no code with the
// translation itself (plan.mjs, write.mjs): it only receives the old → new number pairs the translation claims, and
// checks them by value. Zero broken references is not enough — an article tied to the wrong author breaks none.

import { createHash } from "node:crypto";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Date columns of the translated content; each must hold 'YYYY-MM-DD' (or nothing, where allowed). */
const DATE_COLUMNS = Object.freeze([["players", "birthdate"], ["articles", "date"], ["events", "date"], ["events", "end_date"]]);

function textHash(text) {
  return text === null || text === undefined ? null : createHash("sha256").update(String(text)).digest("hex");
}

/** Empty text and no text are the same value once translated. */
function blank(value) {
  return value === null || value === undefined || value === "" ? null : value;
}

/** JSON with sorted keys: column order differs between databases that grew by ALTER TABLE and fresh ones. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

function same(a, b) {
  return canonical(a) === canonical(b);
}

/** Every difference between the translated database and what it must hold; an empty list means it reconciles. */
export function reconcile(database, { reference, answersFile, pairs, losses }) {
  const all = (sql, ...values) => database.prepare(sql).all(...values);
  const problems = [];
  const expect = (where, actual, expected) => {
    if (!same(actual, expected)) problems.push(`${where}: expected ${JSON.stringify(expected)}, found ${JSON.stringify(actual)}.`);
  };
  const answers = new Map(answersFile.questions.map((question) => [question.id, question.answer]));

  // The pairs must cover every old record exactly once and point at distinct new records.
  const pairMap = (name, oldIds) => {
    const map = new Map(pairs[name]);
    const news = new Set(map.values());
    if (map.size !== pairs[name].length || news.size !== map.size) problems.push(`${name}: the number pairs repeat an old or a new number.`);
    expect(`${name}: old numbers paired`, [...map.keys()].sort((a, b) => a - b), [...oldIds].sort((a, b) => a - b));
    return map;
  };
  const teamPairs = pairMap("teams", reference.teams.map((team) => team.oldId));
  const playerPairs = pairMap("players", reference.players.map((player) => player.oldId));
  const staffPairs = pairMap("coaches", reference.coaches.map((coach) => coach.oldId));

  const photoUrl = new Map(all("SELECT id, url FROM photos").map((row) => [row.id, row.url]));
  const url = (id) => (id === null ? null : photoUrl.get(id) ?? `missing photo ${id}`);
  const teamName = new Map(all("SELECT id, name FROM teams").map((row) => [row.id, row.name]));
  const namesOf = (ids) => ids.map((id) => teamName.get(id)).sort();
  const sportKey = new Map(all("SELECT id, key FROM sports").map((row) => [row.id, row.key]));
  const seasonName = new Map(all("SELECT id, name FROM seasons").map((row) => [row.id, row.name]));
  const byId = (sql) => new Map(all(sql).map((row) => [row.id, row]));
  const count = (tableName) => all(`SELECT COUNT(*) AS n FROM ${tableName}`)[0].n;

  // Teams, with the owner's genders and main teams.
  expect("teams: count", count("teams"), reference.teams.length);
  const teams = byId("SELECT * FROM teams");
  for (const old of reference.teams) {
    const team = teams.get(teamPairs.get(old.oldId));
    const where = `team ${old.oldId} ${old.name}`;
    if (!team) {
      problems.push(`${where}: no translated team.`);
      continue;
    }
    expect(where, { name: team.name, sport: sportKey.get(team.sport_id), sort: team.sort, groupPhoto: url(team.group_photo_id), active: team.is_active },
      { name: old.name, sport: old.sport, sort: old.sort, groupPhoto: blank(old.groupPhoto), active: 1 });
    expect(`${where} gender`, team.gender, answers.get(`team-gender:${old.oldId}`));
  }

  // Sports and seasons, from the answers.
  const seasonAnswer = answers.get("seasons");
  for (const sport of all("SELECT * FROM sports ORDER BY id")) {
    const main = answers.get(`main-team:${sport.key}`);
    expect(`sport ${sport.key} main team`, sport.main_team_id, main === "none" ? null : teamPairs.get(main));
    expect(`sport ${sport.key} current season`, seasonName.get(sport.current_season_id), seasonAnswer[sport.key]?.current);
    expect(`sport ${sport.key} seasons`, all("SELECT name FROM seasons WHERE sport_id = ? ORDER BY name", sport.id).map((row) => row.name),
      [...(seasonAnswer[sport.key]?.create ?? [])].sort());
    if (sport.key === "futsal") expect("futsal description", blank(sport.description), blank(reference.settings.futsalDescription));
  }
  expect("sports", all("SELECT key FROM sports ORDER BY key").map((row) => row.key), Object.keys(seasonAnswer).sort());

  // Players and their rosters in the answered season.
  expect("players: count", count("players"), reference.players.length);
  const players = byId("SELECT * FROM players");
  for (const old of reference.players) {
    const player = players.get(playerPairs.get(old.oldId));
    const where = `player ${old.oldId} ${old.name}`;
    if (!player) {
      problems.push(`${where}: no translated player.`);
      continue;
    }
    const rosters = all("SELECT * FROM team_rosters WHERE player_id = ?", player.id);
    expect(where, {
      name: player.name, birthdate: player.birthdate, nationality: player.nationality, number: player.number, position: player.position,
      photo: url(player.photo_id), status: player.status, visible: player.is_visible, teams: namesOf(rosters.map((row) => row.team_id)),
    }, {
      name: old.name, birthdate: old.birthdate, nationality: old.nationality, number: old.number, position: old.position,
      photo: blank(old.photo), status: "active", visible: 1, teams: old.teams,
    });
    for (const roster of rosters) {
      const sport = sportKey.get(teams.get(roster.team_id)?.sport_id);
      const football = sport === "football";
      expect(`${where} roster in ${teamName.get(roster.team_id)}`,
        { season: seasonName.get(roster.season_id), number: roster.number, position: roster.position, photo: roster.photo_id, left: roster.has_left },
        { season: seasonAnswer[sport]?.rosters, number: football ? old.number : null, position: football ? old.position : null, photo: null, left: 0 });
    }
  }
  expect("team_rosters: count", count("team_rosters"), reference.players.reduce((sum, player) => sum + player.teams.length, 0));

  // Coaches as staff: role, teams or the whole club, licence, photo.
  expect("staff: count", count("staff"), reference.coaches.length);
  const staff = byId("SELECT * FROM staff");
  for (const old of reference.coaches) {
    const person = staff.get(staffPairs.get(old.oldId));
    const where = `coach ${old.oldId} ${old.name}`;
    if (!person) {
      problems.push(`${where}: no translated staff.`);
      continue;
    }
    const positions = all("SELECT r.name AS role, p.team_id FROM staff_positions p JOIN staff_roles r ON r.id = p.role_id WHERE p.staff_id = ?", person.id);
    const wholeClub = old.teams.length === 0 && answers.get(`coach-without-team:${old.oldId}`) === "whole-club";
    const hasRole = old.position.trim() !== "";
    expect(where, {
      name: person.name, photo: url(person.photo_id), status: person.status, visible: person.is_visible,
      roles: [...new Set(positions.map((position) => position.role))], teams: namesOf(positions.filter((p) => p.team_id !== null).map((p) => p.team_id)),
      wholeClub: positions.some((position) => position.team_id === null),
    }, {
      name: old.name, photo: blank(old.photo), status: "active", visible: 1,
      roles: hasRole && (old.teams.length > 0 || wholeClub) ? [old.position] : [], teams: hasRole ? old.teams : [], wholeClub: hasRole && wholeClub,
    });
    for (const part of [old.license, old.authority].filter((value) => value && value.trim())) {
      if (!(person.description ?? "").includes(part.trim().replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"))) {
        problems.push(`${where}: description does not carry "${part}".`);
      }
    }
  }

  // Content that keeps its numbers.
  const staffName = new Map([...staff.values()].map((row) => [row.id, row.name]));
  const galleryOf = (tableName, column, id) => all(`SELECT photo_id FROM ${tableName} WHERE ${column} = ? ORDER BY position, id`, id).map((row) => url(row.photo_id));
  expect("articles: numbers", all("SELECT id FROM articles ORDER BY id").map((row) => row.id), reference.articles.map((article) => article.id));
  const articles = byId("SELECT * FROM articles");
  for (const old of reference.articles) {
    const article = articles.get(old.id);
    if (!article) continue;
    expect(`article ${old.id}`, {
      id: article.id, slug: article.slug, title: article.title, date: article.date, category: article.category, excerpt: article.excerpt,
      teams: namesOf(all("SELECT team_id FROM article_teams WHERE article_id = ?", old.id).map((row) => row.team_id)), author: article.author_staff_id === null ? null : staffName.get(article.author_staff_id),
      cover: url(article.photo_id), gallery: galleryOf("article_photos", "article_id", old.id), body: textHash(article.body),
    }, old);
  }

  expect("events: numbers", all("SELECT id FROM events ORDER BY id").map((row) => row.id), reference.events.map((event) => event.id));
  const events = byId("SELECT e.*, v.name AS venue FROM events e LEFT JOIN venues v ON v.id = e.venue_id");
  for (const old of reference.events) {
    const event = events.get(old.id);
    if (!event) continue;
    expect(`event ${old.id}`, {
      id: event.id, title: event.title, date: event.date, startTime: event.start_time, endDate: event.end_date, endTime: event.end_time,
      venue: event.venue, notes: event.notes, description: textHash(event.description), cover: url(event.photo_id),
      gallery: galleryOf("event_photos", "event_id", old.id), teams: namesOf(all("SELECT team_id FROM event_teams WHERE event_id = ?", old.id).map((row) => row.team_id)),
    }, { ...old, cover: blank(old.cover) });
  }

  expect("club pages: numbers", all("SELECT id FROM club_pages ORDER BY id").map((row) => row.id), reference.clubPages.map((page) => page.id));
  const pages = byId("SELECT * FROM club_pages");
  for (const old of reference.clubPages) {
    const page = pages.get(old.id);
    if (!page) continue;
    const photos = all("SELECT photo_id, alt, caption FROM club_page_photos WHERE club_page_id = ? ORDER BY position, id", old.id)
      .map((row) => ({ src: url(row.photo_id), alt: row.alt ?? "", caption: row.caption ?? "" }));
    const actions = all("SELECT label, href, style, new_tab FROM club_page_actions WHERE club_page_id = ? ORDER BY position, id", old.id)
      .map((row) => ({ label: row.label, href: row.href, style: row.style, newTab: row.new_tab === 1 }));
    expect(`club page ${old.id}`, {
      id: page.id, slug: page.slug, title: page.title, description: page.description, published: page.is_published === 1, order: page.display_order,
      updatedAt: page.updated_at, body: textHash(page.body), layout: page.layout, photos, actions,
    }, {
      id: old.id, slug: old.slug, title: old.title, description: old.description, published: old.published, order: old.order, updatedAt: old.updatedAt, body: old.body,
      layout: old.media.layout ?? "gallery",
      photos: old.media.photos.filter((photo) => photo.kept).map(({ src, alt, caption }) => ({ src, alt, caption })),
      actions: old.media.actions.filter((action) => action.kept).map(({ label, href, style, newTab }) => ({ label, href, style, newTab })),
    });
  }

  expect("partners: numbers", all("SELECT id FROM partners ORDER BY id").map((row) => row.id), reference.partners.map((partner) => partner.id));
  const partners = byId("SELECT p.*, f.url, f.width, f.height FROM partners p JOIN photos f ON f.id = p.photo_id");
  for (const old of reference.partners) {
    const partner = partners.get(old.id);
    if (!partner) continue;
    expect(`partner ${old.id}`, {
      id: partner.id, name: partner.name, website: partner.website_url, logo: partner.url, size: partner.size,
      width: partner.width, height: partner.height, needsWhite: partner.needs_white === 1,
    }, old);
  }

  // Every gallery element the reference finds dropped or shortened must be on the owner's list of losses.
  const pageLosses = (items) => items.map((item) => item.where).filter((where) => where.startsWith("club page ")).sort();
  expect("club page losses for the owner", pageLosses(losses), pageLosses(reference.unrecognised));

  // Settings, home photos, places, emblems, polls.
  const [settings] = all("SELECT * FROM site_settings ORDER BY id LIMIT 1");
  const settingsValues = Object.fromEntries(Object.entries(settings ?? {}).filter(([column]) => column !== "id"));
  expect("site settings", settingsValues, reference.settings.values);
  expect("home photos", all("SELECT photo_id FROM home_photos ORDER BY position, id").map((row) => url(row.photo_id)), reference.settings.homePhotos);
  expect("venues", all("SELECT name FROM venues ORDER BY name").map((row) => row.name), reference.venues);
  for (const emblem of reference.emblems) {
    if (![...photoUrl.values()].includes(emblem.photo)) problems.push(`emblem of ${emblem.league}: photo ${emblem.photo} is missing.`);
  }
  expect("polls", { polls: all("SELECT * FROM polls ORDER BY id"), options: all("SELECT * FROM poll_options ORDER BY id") }, reference.polls);

  // Photos: exactly the reference's addresses, each use accounted for.
  expect("photo addresses", [...photoUrl.values()].sort(), reference.photos.addresses);
  const uses = ["teams.group_photo_id", "players.photo_id", "staff.photo_id", "articles.photo_id", "article_photos.photo_id", "events.photo_id",
    "event_photos.photo_id", "club_page_photos.photo_id", "partners.photo_id", "home_photos.photo_id", "team_rosters.photo_id"]
    .reduce((sum, column) => {
      const [tableName, name] = column.split(".");
      return sum + all(`SELECT COUNT(${name}) AS n FROM ${tableName}`)[0].n;
    }, 0);
  expect("photo uses", uses + reference.emblems.length, reference.photos.uses);

  // Counters, dates, the journal, no trace of the old schema.
  const sequence = new Map(all("SELECT name, seq FROM sqlite_sequence").map((row) => [row.name, row.seq]));
  for (const [tableName, counter] of Object.entries(reference.counters)) {
    // A table that never had a record has no counter row; any other has exactly one.
    expect(`counter rows of ${tableName}`, all("SELECT COUNT(*) AS n FROM sqlite_sequence WHERE name = ?", tableName)[0].n, counter > 0 ? 1 : 0);
    expect(`counter of ${tableName}`, sequence.get(tableName) ?? 0, counter);
  }
  for (const [tableName, column] of DATE_COLUMNS) {
    for (const row of all(`SELECT id, ${column} AS value FROM ${tableName} WHERE ${column} IS NOT NULL`)) {
      if (!ISO_DATE.test(row.value)) problems.push(`${tableName} ${row.id} ${column}: "${row.value}" is not YYYY-MM-DD.`);
    }
  }
  expect("journal", all("SELECT actor, actor_user_id, table_name, action FROM audit_log"), [{ actor: "system", actor_user_id: null, table_name: "database", action: "update" }]);
  // Nobody can sign in yet and no visitor's address came along.
  expect("sign-in tables", all("SELECT (SELECT COUNT(*) FROM admin_users) AS users, (SELECT COUNT(*) FROM admin_login_limits) AS attempts")[0], { users: 0, attempts: 0 });
  const leftovers = all("SELECT type, name FROM sqlite_master WHERE name LIKE 'old\\_%' ESCAPE '\\' OR sql LIKE '%old\\_%' ESCAPE '\\'");
  if (leftovers.length > 0) problems.push(`Traces of the old schema: ${leftovers.map((row) => `${row.type} ${row.name}`).join(", ")}.`);
  return problems;
}
