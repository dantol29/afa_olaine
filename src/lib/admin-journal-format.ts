// How a journal row reads to the admin: who, what and "was → became". Shared by the Vēsture tab of a card and the
// journal screen.
import { MERGE_MARK_KEY, mergedFromOf } from "@/lib/write/merge-mark";

type JournalRow = {
  actor: "admin" | "sync" | "system";
  action: "create" | "update" | "delete";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

const RIGA_DATE_TIME = new Intl.DateTimeFormat("lv-LV", {
  timeZone: "Europe/Riga", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

export const ACTOR_LABELS: Record<JournalRow["actor"], string> = { admin: "admins", sync: "fons", system: "sistēma" };
export const ACTION_LABELS: Record<JournalRow["action"], string> = { create: "izveidots", update: "mainīts", delete: "dzēsts" };
export const TABLE_LABELS: Record<string, string> = {
  sports: "Sporta veids", seasons: "Sezona", teams: "Komanda", team_rosters: "Komandas sastāvs", players: "Spēlētājs",
  player_aliases: "Spēlētāja variants", staff: "Cilvēks", staff_positions: "Amats",
  staff_aliases: "Vārda variants", staff_roles: "Loma", photos: "Foto",
  venues: "Vieta", venue_aliases: "Vietas variants", opponents: "Pretinieks", opponent_aliases: "Pretinieka variants",
  championships: "Čempionāts", entries: "Pieteikums", entry_teams: "Saistītā komanda", entry_aliases: "Pieteikuma variants",
  entry_rosters: "Pieteikuma sastāvs", sources: "Avots", source_links: "Avota saite",
  games: "Spēle", game_events: "Notikums", game_lineups: "Spēles sastāvs", game_staff: "Spēles vadība", game_referees: "Tiesnesis",
  game_sources: "Spēles avots",
};

export function tableLabel(table: string): string {
  return TABLE_LABELS[table] ?? table;
}

/** Date and time in Riga, as the admin reads them. */
export function formatJournalTime(createdAt: number): string {
  return RIGA_DATE_TIME.format(new Date(createdAt));
}

/** Fields not worth showing: the record number and the creation mark are in every created row. */
const HIDDEN_FIELDS = new Set(["id", "created_at"]);
const SHOWN_VALUE_LIMIT = 80;

function shown(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > SHOWN_VALUE_LIMIT ? `${text.slice(0, SHOWN_VALUE_LIMIT - 3)}…` : text;
}

/** One line per field: the value on a create or delete, "was → became" on an update; a merge's row says what was merged. */
export function changeLines(row: JournalRow): string[] {
  const mergedFrom = mergedFromOf(row.after);
  const fields = new Set([...Object.keys(row.before ?? {}), ...Object.keys(row.after ?? {})]);
  if (mergedFrom !== null) fields.delete(MERGE_MARK_KEY);
  const isUnchanged = (field: string) => row.action === "update" && JSON.stringify(row.before?.[field] ?? null) === JSON.stringify(row.after?.[field] ?? null);
  // An update row also carries the owner columns of a part, unchanged; they are not a change.
  const lines = [...fields].filter((field) => !HIDDEN_FIELDS.has(field) && !isUnchanged(field)).map((field) => {
    if (row.action === "create") return `${field}: ${shown(row.after?.[field])}`;
    if (row.action === "delete") return `${field}: ${shown(row.before?.[field])}`;
    return `${field}: ${shown(row.before?.[field])} → ${shown(row.after?.[field])}`;
  });
  return mergedFrom === null ? lines : [`apvienots no #${mergedFrom}`, ...lines];
}
