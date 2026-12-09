import type { HistoryRow } from "@/lib/admin-record-history";

// The "Vēsture" tab of a card: one line per journal row with who changed what, and the changed fields as
// "was → became". A simple list; filters live on the journal screen.

const RIGA_DATE_TIME = new Intl.DateTimeFormat("lv-LV", {
  timeZone: "Europe/Riga", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

const ACTOR_LABELS: Record<HistoryRow["actor"], string> = { admin: "admins", sync: "fons", system: "sistēma" };
const ACTION_LABELS: Record<HistoryRow["action"], string> = { create: "izveidots", update: "mainīts", delete: "dzēsts" };
const TABLE_LABELS: Record<string, string> = {
  sports: "Sporta veids", seasons: "Sezona", teams: "Komanda", staff: "Cilvēks", staff_positions: "Amats",
  staff_aliases: "Vārda variants", staff_roles: "Loma", photos: "Foto",
  venues: "Vieta", venue_aliases: "Vietas variants", opponents: "Pretinieks", opponent_aliases: "Pretinieka variants",
  championships: "Čempionāts", entries: "Pieteikums", entry_teams: "Saistītā komanda", entry_aliases: "Pieteikuma variants",
  entry_rosters: "Pieteikuma sastāvs", sources: "Avots", source_links: "Avota saite",
  games: "Spēle", game_events: "Notikums", game_lineups: "Spēles sastāvs", game_staff: "Spēles vadība", game_referees: "Tiesnesis",
  game_sources: "Spēles avots",
};

/** Fields not worth showing: the record number and the creation mark are in every created row. */
const HIDDEN_FIELDS = new Set(["id", "created_at"]);

function shown(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

function changes(row: HistoryRow): string[] {
  const fields = new Set([...Object.keys(row.before ?? {}), ...Object.keys(row.after ?? {})]);
  return [...fields].filter((field) => !HIDDEN_FIELDS.has(field)).map((field) => {
    if (row.action === "create") return `${field}: ${shown(row.after?.[field])}`;
    if (row.action === "delete") return `${field}: ${shown(row.before?.[field])}`;
    return `${field}: ${shown(row.before?.[field])} → ${shown(row.after?.[field])}`;
  });
}

export function RecordHistory({ rows }: { rows: HistoryRow[] }) {
  if (rows.length === 0) {
    return <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Izmaiņu vēl nav.</p>;
  }
  return (
    <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
      <thead>
        <tr className="border-b border-slate-200 text-slate-400">
          <th className="p-4 font-semibold">Kad</th>
          <th className="p-4 font-semibold">Kas</th>
          <th className="p-4 font-semibold">Ko</th>
          <th className="p-4 font-semibold">Izmaiņas</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
            <td className="whitespace-nowrap p-4 text-slate-500">{RIGA_DATE_TIME.format(new Date(row.createdAt))}</td>
            <td className="p-4 text-slate-500">{ACTOR_LABELS[row.actor]}</td>
            <td className="p-4 font-semibold text-club-navy">
              {TABLE_LABELS[row.table] ?? row.table} — {ACTION_LABELS[row.action]}
            </td>
            <td className="p-4 text-xs text-slate-500">
              {changes(row).map((line) => <span key={line} className="block break-all">{line}</span>)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
