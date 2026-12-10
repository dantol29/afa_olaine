import { notFound } from "next/navigation";

import { AdminLink } from "@/components/admin/admin-link";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { AliasesEditor } from "@/components/admin/aliases-editor";
import { RecordHistory } from "@/components/admin/record-history";
import { players } from "@/db/schema";
import {
  loadPlayerAliases, loadPlayerCard, loadPlayerEntriesAndGames, loadPlayerRosters,
} from "@/lib/admin-player-data";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { STATUS_LABELS } from "@/lib/club-labels";
import { formatFullDate } from "@/lib/date-display";

import { addAlias, deleteAlias } from "../actions";
import { PlayerForm } from "./player-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "komandas", label: "Komandas" },
  { key: "speles", label: "Pieteikumi un spēles" },
  { key: "varianti", label: "Varianti" },
  { key: "vesture", label: "Vēsture" },
] as const;

const EVENT_LABELS: Record<string, string> = {
  goal: "vārti", penalty_goal: "vārti (11 m)", penalty_goal_10m: "vārti (10 m)", own_goal: "pašu vārti",
  missed_penalty: "neiesists sods", yellow: "dzeltenā", second_yellow: "otrā dzeltenā", red: "sarkanā", substitution: "maiņa",
};
const GAME_STATUS_NOTES: Record<string, string> = { cancelled: "atcelta", postponed: "pārcelta", technical: "tehniskais" };

const TABLE_CLASS = "w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm";
const HEAD_ROW_CLASS = "border-b border-slate-200 text-slate-400";
const ROW_CLASS = "border-b border-slate-100 last:border-0";

export default async function AdminPlayerCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);

  if (id === "new") return <PlayerForm mode="create" />;

  const playerId = Number(id);
  if (!Number.isSafeInteger(playerId)) notFound();
  const player = await loadPlayerCard(playerId);
  if (!player) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";
  const mismatch = player.staffMismatch;

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">{player.name}</h1>
      <p className="mb-4 text-sm text-slate-500">
        {formatIsoBirthdate(player.birthdate)} · {STATUS_LABELS[player.status]}
        {player.isVisible ? (
          <> · <AdminLink href={`/speletaji/${player.id}`} className="font-semibold text-club-navy hover:underline">Profils mājaslapā</AdminLink></>
        ) : (
          " · slēpts mājaslapā (profils netiek rādīts)"
        )}
      </p>

      {player.namesakes.length > 0 && (
        <p role="status" className="mb-4 rounded-lg bg-club-gray-light px-3 py-2 text-sm text-club-navy">
          Tāds pats vārds:{" "}
          {player.namesakes.map((other, index) => (
            <span key={other.id}>
              {index > 0 && ", "}
              <AdminLink href={`/admin/speletaji/${other.id}`} className="font-semibold hover:underline">
                {formatIsoBirthdate(other.birthdate)}
              </AdminLink>
              {other.adminNote && <span className="text-slate-500"> ({other.adminNote})</span>}
            </span>
          ))}
          . Pārbaudiet, vai tas ir cits cilvēks.
        </p>
      )}

      {player.linkedStaff && (
        <p role="status" className="mb-4 rounded-lg bg-club-gray-light px-3 py-2 text-sm text-club-navy">
          Tas pats cilvēks vadībā:{" "}
          <AdminLink href={`/admin/vadiba/${player.linkedStaff.id}`} className="font-semibold hover:underline">{player.linkedStaff.name}</AdminLink>.
          {mismatch && (
            <>
              {" "}Vadībā {mismatch.nameDiffers && <>ir cits vārds</>}
              {mismatch.nameDiffers && mismatch.birthdateDiffers && " un "}
              {mismatch.birthdateDiffers && player.linkedStaff.birthdate && <>cits dzimšanas datums ({formatIsoBirthdate(player.linkedStaff.birthdate)})</>}
              . Nekas netiek labots automātiski.
            </>
          )}
        </p>
      )}

      <AdminTabs
        active={active}
        tabs={TABS.map((candidate) => ({ ...candidate, href: `/admin/speletaji/${player.id}?tab=${candidate.key}` }))}
      />
      {active === "pamati" && (
        <>
          <PlayerForm mode="edit" player={{ ...player, birthdate: formatIsoBirthdate(player.birthdate) }} />
          <section aria-labelledby="merge-title" className="mt-10 max-w-md rounded-xl bg-white p-4 shadow-sm">
            <h2 id="merge-title" className="text-sm font-bold text-club-navy">Apvienot spēlētājus</h2>
            <p className="mt-1 text-xs text-slate-400">
              Ja šim cilvēkam ir otrs ieraksts (dublikāts): viss pāriet uz šo spēlētāju, otrs ieraksts tiek dzēsts. Vispirms parāda, kas mainīsies.
            </p>
            <AdminLink
              href={`/admin/speletaji/${player.id}/apvienot`}
              className="mt-3 inline-block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50"
            >
              Apvienot spēlētājus…
            </AdminLink>
          </section>
        </>
      )}
      {active === "komandas" && <PlayerRosters playerId={player.id} />}
      {active === "speles" && <PlayerEntriesAndGames playerId={player.id} />}
      {active === "varianti" && (
        <AliasesEditor
          aliases={await loadPlayerAliases(player.id)}
          addAction={addAlias.bind(null, player.id)}
          deleteAction={deleteAlias}
        />
      )}
      {active === "vesture" && <RecordHistory rows={await loadRecordHistory(players, player.id)} />}
    </div>
  );
}

/** Rosters by season, read-only: they are changed on the team's Sastāvs tab, which each row links to. */
async function PlayerRosters({ playerId }: { playerId: number }) {
  const rows = await loadPlayerRosters(playerId);
  return (
    <div>
      <table className={TABLE_CLASS}>
        <thead>
          <tr className={HEAD_ROW_CLASS}>
            <th className="p-4 font-semibold">Sezona</th>
            <th className="p-4 font-semibold">Komanda</th>
            <th className="p-4 font-semibold">Numurs</th>
            <th className="p-4 font-semibold">Pozīcija</th>
            <th className="p-4 font-semibold">Foto komandā</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={ROW_CLASS}>
              <td className="p-4 text-slate-500">{row.season.name}</td>
              <td className="p-4 font-semibold text-club-navy">
                <AdminLink href={`/admin/komandas/${row.teamId}?tab=sastavs&sezona=${row.season.id}`} className="hover:underline">{row.teamLabel}</AdminLink>
                {!row.teamIsActive && <span className="ml-2 text-xs font-normal text-slate-400">neaktīva</span>}
                {row.hasLeft && <span className="mt-1 block text-xs font-semibold text-club-red">aizgājis</span>}
              </td>
              <td className="p-4 text-slate-500">{row.number ?? "—"}</td>
              <td className="p-4 text-slate-500">{row.position ?? "—"}</td>
              <td className="p-4 text-slate-500">{row.photoUrl ? "ir" : "—"}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={5} className="p-8 text-center text-slate-400">Spēlētājs nav nevienā komandas sastāvā.</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-slate-400">Sastāvus maina komandas kartītē, cilnē Sastāvs.</p>
    </div>
  );
}

/** Entries and games of the player, as plain lists; the entry and game screens come with the championships and games. */
async function PlayerEntriesAndGames({ playerId }: { playerId: number }) {
  const { entries, games } = await loadPlayerEntriesAndGames(playerId);
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="player-entries">
        <h2 id="player-entries" className="mb-3 text-lg font-bold text-club-navy">Pieteikumi</h2>
        <table className={TABLE_CLASS}>
          <thead>
            <tr className={HEAD_ROW_CLASS}>
              <th className="p-4 font-semibold">Sezona</th>
              <th className="p-4 font-semibold">Čempionāts</th>
              <th className="p-4 font-semibold">Pieteikums</th>
              <th className="p-4 font-semibold">Numurs</th>
              <th className="p-4 font-semibold">Pozīcija</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id} className={ROW_CLASS}>
                <td className="p-4 text-slate-500">{entry.seasonName}</td>
                <td className="p-4 text-club-navy">{entry.championshipName}</td>
                <td className="p-4 font-semibold text-club-navy">{entry.entryName}</td>
                <td className="p-4 text-slate-500">{entry.number ?? "—"}</td>
                <td className="p-4 text-slate-500">{entry.position ?? "—"}</td>
              </tr>
            ))}
            {entries.length === 0 && (
              <tr>
                <td colSpan={5} className="p-8 text-center text-slate-400">Spēlētājs nav nevienā pieteikumā.</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="player-games">
        <h2 id="player-games" className="mb-3 text-lg font-bold text-club-navy">Spēles</h2>
        <table className={TABLE_CLASS}>
          <thead>
            <tr className={HEAD_ROW_CLASS}>
              <th className="p-4 font-semibold">Datums</th>
              <th className="p-4 font-semibold">Spēle</th>
              <th className="p-4 font-semibold">Rezultāts</th>
              <th className="p-4 font-semibold">Spēlētājs protokolā</th>
            </tr>
          </thead>
          <tbody>
            {games.map((game) => (
              <tr key={game.id} className={ROW_CLASS}>
                <td className="p-4 text-slate-500">{formatFullDate(game.date)}, {game.startTime}</td>
                <td className="p-4 text-club-navy">
                  {game.home} — {game.away}
                  {GAME_STATUS_NOTES[game.status] && <span className="ml-2 text-xs text-slate-400">{GAME_STATUS_NOTES[game.status]}</span>}
                </td>
                <td className="p-4 text-slate-500">{game.score ?? "—"}</td>
                <td className="p-4 text-slate-500">
                  {[game.inLineup ? "sastāvā" : null, ...game.events.map((kind) => EVENT_LABELS[kind] ?? kind)].filter(Boolean).join(", ")}
                </td>
              </tr>
            ))}
            {games.length === 0 && (
              <tr>
                <td colSpan={4} className="p-8 text-center text-slate-400">Spēlētājs nav nevienas spēles protokolā.</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
