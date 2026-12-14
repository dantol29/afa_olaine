// Recognises the database the translation may start from: AFA's schema 0.1.5 of @dantol29/database plus the futsal
// column that the site's old setup commands added outside the package. Recognition goes by table and column names, not by
// PRAGMA user_version (0 both for this schema and for an empty file) and not by column order or NOT NULL flags: the
// production database grew by ALTER TABLE, so its columns come in another order than in a fresh 0.1.5 database
// (checked on the production snapshot of 2026-12-09).

import { SCHEMA_VERSION } from "@olaine/database-1.0.0/schema-sql";

/** Tables of the old schema and their columns, sorted. */
export const OLD_SCHEMA = Object.freeze({
  admin_login_limits: ["count", "key", "reset_at"],
  articles: ["author_coach_id", "body", "category", "created_at", "date", "excerpt", "highlights", "id", "image", "slug", "team_id", "title"],
  club_logo_names: ["club_logo_id", "id", "name"],
  club_logos: ["created_at", "id", "logo_url"],
  club_pages: ["body", "created_at", "description", "display_order", "id", "images", "is_published", "slug", "title", "updated_at"],
  coach_teams: ["coach_id", "team_id"],
  coaches: ["authority", "created_at", "id", "license", "name", "photo_url", "position"],
  cron_job_statuses: ["finished_at", "imported_count", "job", "last_email_error", "last_success_at", "message", "needs_review_count", "started_at", "status"],
  event_teams: ["event_id", "team_id"],
  events: ["created_at", "date", "description", "end_date", "end_time", "gallery", "id", "image", "location", "notes", "start_time", "title"],
  games: ["away_score", "away_team", "created_at", "date", "end_time", "home_score", "home_team", "id", "league", "league_source_id", "location", "notes", "source", "start_time", "team_id"],
  league_sources: ["created_at", "display_order", "id", "is_main_league", "label", "logo_url", "standings_url", "team_id", "top_scorers_url", "url"],
  partners: ["created_at", "id", "logo_height", "logo_url", "logo_width", "name", "needs_white", "size", "website_url"],
  player_teams: ["goals", "player_id", "team_id"],
  players: ["birthdate", "created_at", "id", "name", "nationality", "number", "photo_url", "position"],
  poll_options: ["created_at", "id", "label", "poll_id", "votes"],
  polls: ["created_at", "id", "question"],
  site_settings: ["bank_account", "bank_code", "bank_name", "email", "futsal_description", "header_federation_name", "header_federation_url", "header_join_name", "header_join_url", "header_tv_name", "header_tv_url", "id", "legal_address", "legal_name", "phone", "reg_nr", "sakumlapas_atteli", "stadium_address", "updated_at"],
  teams: ["created_at", "group_photo_url", "id", "is_futsal", "is_main", "name", "sort"],
  training_coaches: ["coach_id", "training_id"],
  training_locations: ["created_at", "id", "name"],
  training_teams: ["team_id", "training_id"],
  trainings: ["created_at", "date", "end_time", "id", "location", "notes", "start_time"],
});

/** A table only the new schema has: its presence means the database was already translated or newly installed. */
const NEW_SCHEMA_MARKER = "sports";

function readShape(database) {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  return Object.fromEntries(tables.map(({ name }) => [
    name,
    database.prepare("SELECT name FROM pragma_table_info(?)").all(name).map((column) => column.name).sort(),
  ]));
}

/**
 * What kind of database this is: { kind: "old" } for the schema the translation starts from, otherwise
 * { kind: "empty" | "new" | "unknown", problems } with what differs.
 */
export function recogniseSchema(database) {
  const userVersion = database.prepare("PRAGMA user_version").get().user_version;
  const shape = readShape(database);
  const names = Object.keys(shape);
  if (userVersion === SCHEMA_VERSION || names.includes(NEW_SCHEMA_MARKER)) {
    return { kind: "new", problems: [`The database already has schema 1.0.0 (user_version ${userVersion}); it is never translated again.`] };
  }
  if (userVersion !== 0) return { kind: "unknown", problems: [`Unknown schema version ${userVersion}.`] };
  if (names.length === 0) return { kind: "empty", problems: ["The database is empty; there is nothing to translate."] };

  const problems = [];
  for (const [table, columns] of Object.entries(OLD_SCHEMA)) {
    if (!shape[table]) {
      problems.push(`Table ${table} is missing.`);
      continue;
    }
    const missing = columns.filter((column) => !shape[table].includes(column));
    const extra = shape[table].filter((column) => !columns.includes(column));
    if (missing.length > 0) problems.push(`${table}: missing column(s) ${missing.join(", ")}.`);
    if (extra.length > 0) problems.push(`${table}: unknown column(s) ${extra.join(", ")}.`);
  }
  const unknownTables = names.filter((name) => !OLD_SCHEMA[name]);
  if (unknownTables.length > 0) problems.push(`Unknown table(s): ${unknownTables.join(", ")}.`);
  return problems.length === 0 ? { kind: "old" } : { kind: "unknown", problems };
}
