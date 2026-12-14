import { notFound } from "next/navigation";

import { AdminLink } from "@/components/admin/admin-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { AliasesEditor } from "@/components/admin/aliases-editor";
import { RecordHistory } from "@/components/admin/record-history";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { players } from "@/db/schema";
import {
  loadPlayerAliases, loadPlayerCard, loadPlayerEntriesAndGames, loadPlayerRosters,
} from "@/lib/admin-player-data";
import { GAME_TITLE_WRAP_CLASS, keepNumberWithName } from "@/lib/game-title-wrap";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { requireAdmin } from "@/lib/admin-session";
import { countPlayerTabs } from "@/lib/admin-tab-counts";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { STATUS_LABELS } from "@/lib/club-labels";
import { formatFullDate } from "@/lib/date-display";

import { addAlias, deleteAlias } from "../actions";
import { PlayerForm } from "./player-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "komandas", label: "Komandas" },
  { key: "pieteikumi", label: "Pieteikumi" },
  { key: "speles", label: "Spēles" },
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
  await requireAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);

  if (id === "new") return <PlayerForm mode="create" />;

  const playerId = Number(id);
  if (!Number.isSafeInteger(playerId)) notFound();
  const player = await loadPlayerCard(playerId);
  if (!player) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";
  const mismatch = player.staffMismatch;
  const counted = await countPlayerTabs(player.id);
  const tabCounts: Partial<Record<(typeof TABS)[number]["key"], number>> = {
    komandas: counted.teams, pieteikumi: counted.entries, speles: counted.games, varianti: counted.variants,
  };

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">{player.name}</h1>
      <p className="mb-4 text-sm text-slate-500">
        {formatIsoBirthdate(player.birthdate)} · {STATUS_LABELS[player.status]}
        {player.isVisible ? (
          <> · <TextLink href={`/speletaji/${player.id}`} className="font-semibold text-club-navy">Profils mājaslapā</TextLink></>
        ) : (
          " · slēpts mājaslapā (profils netiek rādīts)"
        )}
      </p>

      {player.namesakes.length > 0 && (
        <p role="status" className="mb-4 rounded-lg bg-club-gray-light px-3 py-2 text-sm text-club-navy">
          Tāds pats <span className="whitespace-nowrap">vārds <HelpTip topic="player.namesake" label="Tāds pats vārds" /></span>:{" "}
          {player.namesakes.map((other, index) => (
            <span key={other.id}>
              {index > 0 && ", "}
              <TextLink href={`/admin/speletaji/${other.id}`} className="font-semibold">
                {formatIsoBirthdate(other.birthdate)}
              </TextLink>
              {other.adminNote && <span className="text-slate-500"> ({other.adminNote})</span>}
            </span>
          ))}
          . Pārbaudiet, vai tas ir cits cilvēks.
        </p>
      )}

      {player.linkedStaff && (
        <p role="status" className="mb-4 rounded-lg bg-club-gray-light px-3 py-2 text-sm text-club-navy">
          Tas pats cilvēks vadībā:{" "}
          <TextLink href={`/admin/vadiba/${player.linkedStaff.id}`} className="font-semibold">{player.linkedStaff.name}</TextLink>.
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
        tabs={TABS.map((candidate) => ({ ...candidate, href: `/admin/speletaji/${player.id}?tab=${candidate.key}`, count: tabCounts[candidate.key] }))}
      />
      {active === "pamati" && (
        <>
          <PlayerForm mode="edit" player={{ ...player, birthdate: formatIsoBirthdate(player.birthdate) }} />
          <section aria-labelledby="merge-title" className="mt-10 max-w-md rounded-xl bg-white p-4 shadow-sm">
            <div className="flex items-center gap-1">
              <h2 id="merge-title" className="text-sm font-bold text-club-navy">Apvienot spēlētājus</h2>
              <HelpTip topic="player.merge" label="Apvienot spēlētājus" />
            </div>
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
      {active === "pieteikumi" && <PlayerEntries playerId={player.id} />}
      {active === "speles" && <PlayerGames playerId={player.id} />}
      {active === "varianti" && (
        <AliasesEditor
          help={<HelpTip topic="player.aliases" label="Varianti" />}
          aliases={await loadPlayerAliases(player.id)}
          addAction={addAlias.bind(null, player.id)}
          deleteAction={deleteAlias}
        />
      )}
      {active === "vesture" && <RecordHistory card={{ table: "players", key: String(player.id) }} rows={await loadRecordHistory(players, player.id)} />}
    </div>
  );
}

/** Rosters by season, read-only: they are changed on the team's Sastāvs tab, which each row links to. */
async function PlayerRosters({ playerId }: { playerId: number }) {
  const rows = await loadPlayerRosters(playerId);
  return (
    <div>
      <TableScroll>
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
                  <TextLink href={`/admin/komandas/${row.teamId}?tab=sastavs&sezona=${row.season.id}`}>{row.teamLabel}</TextLink>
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
      </TableScroll>
      <p className="mt-3 text-xs text-slate-400">Sastāvus maina komandas kartītē, cilnē Sastāvs.</p>
    </div>
  );
}

/** The entries (championship rosters) the player is in, freshest season first. */
async function PlayerEntries({ playerId }: { playerId: number }) {
  const { entries } = await loadPlayerEntriesAndGames(playerId);
  return (
    <TableScroll>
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
              <td className="p-4 text-club-navy"><TextLink href={`/admin/cempionati/${entry.championshipId}`}>{entry.championshipName}</TextLink></td>
              <td className="p-4 font-semibold text-club-navy"><TextLink href={`/admin/cempionati/pieteikums/${entry.entryId}?tab=pieteikums`}>{entry.entryName}</TextLink></td>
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
    </TableScroll>
  );
}

/** The games whose lineup or protocol names the player, newest first. */
async function PlayerGames({ playerId }: { playerId: number }) {
  const { games } = await loadPlayerEntriesAndGames(playerId);
  return (
    <TableScroll>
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
                <TextLink href={`/admin/speles/${game.id}`} className={GAME_TITLE_WRAP_CLASS}>{keepNumberWithName(`${game.home} — ${game.away}`)}</TextLink>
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
    </TableScroll>
  );
}
