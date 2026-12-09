// The owner's lists after the translation (product plan §8, technical plan 4.1а) and the check before the snapshot
// for production.
//
// Lists, made while translating and kept in the migration's journal row, so they survive a lost report:
//   - manual games: old games are not carried over; each manual one is entered again or marked "skip";
//   - emblems of old leagues: carried as photos without an owner; each is attached to a championship or "not needed";
//   - links to old addresses of players, coaches and teams in texts and buttons, with the new address to use
//     (player and team numbers change; the owner edits these texts by hand).
// The check before the snapshot refuses while any manual game or emblem has no decision of the owner (a decisions
// file, checked against the database), or while any text still holds the test site's address.

export const DECISIONS_FORMAT = 1;
export const DEFAULT_TEST_HOST = "test.afaolaine.lv";
export const SKIP_GAME = "skip";
export const EMBLEM_NOT_NEEDED = "not-needed";

/**
 * Old addresses with a record number, and how the new site addresses the same record. Player and coach addresses
 * change shape, so a link found after the owner's edits is still an old one (`rescan`). Team links keep their shape
 * with a new number: a fixed link looks like an unfixed one, so they are listed once, at the translation.
 */
const OLD_ADDRESSES = Object.freeze([
  { kind: "player", pattern: /\/komanda\/speletaji\/(\d+)/g, pairs: "players", rescan: true, address: (id) => `/speletaji/${id}` },
  { kind: "coach", pattern: /\/komanda\/treneri\/(\d+)/g, pairs: "coaches", rescan: true, address: (id) => `/vadiba/${id}` },
  { kind: "team calendar", pattern: /\/kalendars\/komanda\/(\d+)\.ics/g, pairs: "teams", address: (id) => `/kalendars/komanda/${id}.ics` },
  // In stored HTML the & of a link reads &amp;.
  { kind: "team filter", pattern: /(?:[?&]|&amp;)komanda=(\d+)/g, pairs: "teams", address: (id) => `?komanda=${id}` },
  // The old /akademija and /futzals pages had an anchor per team; the new ones select the team with ?komanda=.
  { kind: "team anchor", pattern: /(\/akademija|\/futzals)#team-(\d+)/g, pairs: "teams", number: 2, address: (id, match) => `${match[1]}?komanda=${id}` },
]);

/** Texts the owner may have put links into, by table: the columns to search and how to name the record. */
const LINK_TEXTS = Object.freeze([
  { table: "articles", columns: ["title", "excerpt", "body"], name: (row) => `article ${row.id}` },
  { table: "events", columns: ["title", "notes", "description"], name: (row) => `event ${row.id}` },
  { table: "club_pages", columns: ["title", "description", "body"], name: (row) => `club page ${row.id}` },
  { table: "club_page_actions", columns: ["label", "href"], name: (row) => `club page ${row.club_page_id} button ${row.position + 1}` },
  { table: "site_settings", columns: null, name: () => "site settings" },
  { table: "sports", columns: ["description"], name: (row) => `sport ${row.key}` },
  { table: "staff", columns: ["description"], name: (row) => `staff ${row.id}` },
  { table: "partners", columns: ["website_url"], name: (row) => `partner ${row.id}` },
]);

function textColumns(row, columns) {
  return (columns ?? Object.keys(row)).filter((column) => typeof row[column] === "string");
}

/**
 * Every link to an old numbered address in the translated texts (plan rows), with the address to use instead.
 * `rescanOnly` keeps to the addresses that cannot look fixed (player and coach pages).
 */
export function findOldLinks(rows, pairs, { rescanOnly = false } = {}) {
  const maps = Object.fromEntries(Object.entries(pairs).map(([name, list]) => [name, new Map(list)]));
  const found = [];
  for (const { table, columns, name } of LINK_TEXTS) {
    for (const row of rows[table] ?? []) {
      for (const column of textColumns(row, columns)) {
        for (const address of OLD_ADDRESSES.filter((item) => !rescanOnly || item.rescan)) {
          for (const match of row[column].matchAll(address.pattern)) {
            const oldId = Number(match[address.number ?? 1]);
            const newId = maps[address.pairs].get(oldId);
            found.push({
              where: `${name(row)} ${column}`, kind: address.kind, found: match[0],
              useInstead: newId === undefined ? null : address.address(newId, match),
              note: newId === undefined ? `no ${address.kind.split(" ")[0]} ${oldId} in the old database` : null,
            });
          }
        }
      }
    }
  }
  return found;
}

/** Manual games and league emblems of the old database: what the owner decides on before the snapshot. */
export function findOwnerItems(database) {
  const all = (sql) => database.prepare(sql).all();
  const manualGames = all(`SELECT g.id, g.date, g.start_time, g.home_team, g.away_team, g.home_score, g.away_score, g.location, t.name AS team
    FROM games g LEFT JOIN teams t ON t.id = g.team_id WHERE g.source = 'manual' ORDER BY g.date, g.start_time, g.id`).map((game) => ({
    key: `manual-game:${game.id}`, date: game.date, time: game.start_time, home: game.home_team, away: game.away_team,
    score: game.home_score === null ? null : `${game.home_score}:${game.away_score}`, place: game.location, team: game.team,
  }));
  const emblems = all("SELECT id, label, logo_url FROM league_sources WHERE logo_url IS NOT NULL AND logo_url <> '' ORDER BY id")
    .map((league) => ({ key: `emblem:${league.id}`, league: league.label, photo: league.logo_url }));
  return { manualGames, emblems };
}

/** The decisions file to fill in: every manual game and emblem with an empty decision. */
export function decisionsTemplate(lists) {
  return {
    format: DECISIONS_FORMAT,
    howTo: {
      manualGame: `{"enteredAs": <number of the game entered again>} or "${SKIP_GAME}"`,
      emblem: `{"championship": <number of the championship it is the logo of>} or "${EMBLEM_NOT_NEEDED}"`,
    },
    items: [
      ...lists.manualGames.map((game) => ({ key: game.key, about: game, decision: null })),
      ...lists.emblems.map((emblem) => ({ key: emblem.key, about: emblem, decision: null })),
    ],
  };
}

/** Why the owner's decisions do not close the lists in this database; empty when every item is closed. */
export function findDecisionProblems(database, lists, decisionsFile) {
  if (decisionsFile?.format !== DECISIONS_FORMAT || !Array.isArray(decisionsFile.items)) {
    return [`The decisions file is not format ${DECISIONS_FORMAT} with a list of items.`];
  }
  const decided = new Map(decisionsFile.items.map((item) => [item?.key, item?.decision]));
  const get = (sql, ...values) => database.prepare(sql).get(...values);
  const problems = [];
  const claimed = new Map();
  for (const game of lists.manualGames) {
    const decision = decided.get(game.key);
    const label = `Manual game ${game.date} ${game.home} – ${game.away} (${game.key})`;
    if (decision === SKIP_GAME) continue;
    if (!Number.isInteger(decision?.enteredAs)) {
      problems.push(`${label}: no decision; enter it again and write {"enteredAs": <game number>}, or "${SKIP_GAME}".`);
      continue;
    }
    // The decision is a game entered again by hand: one game for one item, not a game a source brought in.
    if (claimed.has(decision.enteredAs)) problems.push(`${label}: game ${decision.enteredAs} is already the decision for ${claimed.get(decision.enteredAs)}.`);
    claimed.set(decision.enteredAs, game.key);
    const entered = get("SELECT id, date, (SELECT COUNT(*) FROM game_sources s WHERE s.game_id = games.id) AS sources FROM games WHERE id = ?", decision.enteredAs);
    if (!entered) problems.push(`${label}: game ${decision.enteredAs} does not exist.`);
    else if (entered.date !== game.date) problems.push(`${label}: game ${decision.enteredAs} is on ${entered.date}, not ${game.date}.`);
    else if (entered.sources > 0) problems.push(`${label}: game ${decision.enteredAs} came from a source, it is not the manual game entered again.`);
  }
  for (const emblem of lists.emblems) {
    const decision = decided.get(emblem.key);
    const label = `Emblem of ${emblem.league} (${emblem.key})`;
    if (decision === EMBLEM_NOT_NEEDED) continue;
    if (!Number.isInteger(decision?.championship)) {
      problems.push(`${label}: no decision; attach it to a championship and write {"championship": <number>}, or "${EMBLEM_NOT_NEEDED}".`);
      continue;
    }
    const championship = get("SELECT c.id, p.url FROM championships c LEFT JOIN photos p ON p.id = c.logo_photo_id WHERE c.id = ?", decision.championship);
    if (!championship) problems.push(`${label}: championship ${decision.championship} does not exist.`);
    else if (championship.url !== emblem.photo) problems.push(`${label}: championship ${decision.championship} has logo ${championship.url ?? "none"}, not ${emblem.photo}.`);
  }
  const known = new Set([...lists.manualGames, ...lists.emblems].map((item) => item.key));
  for (const key of decided.keys()) {
    if (!known.has(key)) problems.push(`The decisions file names ${key}, which is on no list of this database.`);
  }
  return problems;
}

/** Every place in the database's content that still holds the test site's address. */
export function findTestAddress(database, host) {
  const needle = host.toLowerCase();
  const places = [];
  for (const { table, columns, name } of LINK_TEXTS) {
    for (const row of database.prepare(`SELECT * FROM "${table}"`).all()) {
      for (const column of textColumns(row, columns)) {
        if (row[column].toLowerCase().includes(needle)) places.push(`${name(row)} ${column}`);
      }
    }
  }
  return places;
}
