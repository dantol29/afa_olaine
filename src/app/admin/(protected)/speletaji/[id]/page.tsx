import { notFound } from "next/navigation";

import { AppLink } from "@/components/app-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { AliasesEditor } from "@/components/admin/aliases-editor";
import { CsvExportLink } from "@/components/admin/csv-export-link";
import { CoachHistory, PlayerHistory } from "@/components/admin/season-stats";
import { loadPlayerCoachHistory, loadPlayerHistory } from "@/lib/admin-season-stats";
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
  { key: "statistika", label: "Statistika" },
  { key: "varianti", label: "Varianti" },
  { key: "vesture", label: "Vēsture" },
] as const;

const EVENT_LABELS: Record<string, string> = {
  goal: "vārti", penalty_goal: "vārti (11 m)", penalty_goal_10m: "vārti (10 m)", own_goal: "pašu vārti",
  missed_penalty: "neiesists sods", yellow: "dzeltenā", second_yellow: "otrā dzeltenā", red: "sarkanā", substitution: "maiņa",
};
const GAME_STATUS_NOTES: Record<string, string> = { cancelled: "atcelta", postponed: "pārcelta", technical: "tehniskais" };

const TABLE_CLASS = "w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm";
const HEAD_ROW_CLASS = "border-b border-line-strong text-fg-subtle";
const ROW_CLASS = "border-b border-line last:border-0";

export default async function AdminPlayerCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const user = await requireAdmin();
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
      <h1 className="mb-1 text-2xl font-extrabold text-fg">{player.name}</h1>
      <p className="mb-4 text-sm text-fg-subtle">
        {formatIsoBirthdate(player.birthdate)} · {STATUS_LABELS[player.status]}
        {player.isVisible ? (
          <> · <TextLink href={`/speletaji/${player.id}`} className="font-semibold text-fg">Profils mājaslapā</TextLink></>
        ) : (
          " · slēpts mājaslapā (profils netiek rādīts)"
        )}
      </p>

      {player.namesakes.length > 0 && (
        <p role="status" className="mb-4 rounded-lg bg-field px-3 py-2 text-sm text-fg">
          Tāds pats <span className="whitespace-nowrap">vārds <HelpTip topic="player.namesake" label="Tāds pats vārds" /></span>:{" "}
          {player.namesakes.map((other, index) => (
            <span key={other.id}>
              {index > 0 && ", "}
              <TextLink href={`/admin/speletaji/${other.id}`} className="font-semibold">
                {formatIsoBirthdate(other.birthdate)}
              </TextLink>
              {other.adminNote && <span className="text-fg-subtle"> ({other.adminNote})</span>}
            </span>
          ))}
          . Pārbaudiet, vai tas ir cits cilvēks.
        </p>
      )}

      {player.linkedStaff && (
        <p role="status" className="mb-4 rounded-lg bg-field px-3 py-2 text-sm text-fg">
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
          <section aria-labelledby="merge-title" className="mt-10 max-w-md rounded-xl bg-surface p-4 shadow-sm">
            <div className="flex items-center gap-1">
              <h2 id="merge-title" className="text-sm font-bold text-fg">Apvienot spēlētājus</h2>
              <HelpTip topic="player.merge" label="Apvienot spēlētājus" />
            </div>
            <p className="mt-1 text-xs text-fg-subtle">
              Ja šim cilvēkam ir otrs ieraksts (dublikāts): viss pāriet uz šo spēlētāju, otrs ieraksts tiek dzēsts. Vispirms parāda, kas mainīsies.
            </p>
            <AppLink
              href={`/admin/speletaji/${player.id}/apvienot`}
              className="mt-3 inline-block rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm font-semibold text-fg hover:bg-surface-hover"
            >
              Apvienot spēlētājus…
            </AppLink>
          </section>
        </>
      )}
      {active === "komandas" && <PlayerRosters playerId={player.id} />}
      {active === "pieteikumi" && <PlayerEntries playerId={player.id} />}
      {active === "speles" && <PlayerGames playerId={player.id} />}
      {active === "statistika" && <PlayerStatistics playerId={player.id} canExport={user.role === "owner"} />}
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
                <td className="p-4 text-fg-subtle">{row.season.name}</td>
                <td className="p-4 font-semibold text-fg">
                  <TextLink href={`/admin/komandas/${row.teamId}?tab=sastavs&sezona=${row.season.id}`}>{row.teamLabel}</TextLink>
                  {!row.teamIsActive && <span className="ml-2 text-xs font-normal text-fg-subtle">neaktīva</span>}
                  {row.hasLeft && <span className="mt-1 block text-xs font-semibold text-brand">aizgājis</span>}
                </td>
                <td className="p-4 text-fg-subtle">{row.number ?? "—"}</td>
                <td className="p-4 text-fg-subtle">{row.position ?? "—"}</td>
                <td className="p-4 text-fg-subtle">{row.photoUrl ? "ir" : "—"}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="p-8 text-center text-fg-subtle">Spēlētājs nav nevienā komandas sastāvā.</td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
      <p className="mt-3 text-xs text-fg-subtle">Sastāvus maina komandas kartītē, cilnē Sastāvs.</p>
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
              <td className="p-4 text-fg-subtle">{entry.seasonName}</td>
              <td className="p-4 text-fg"><TextLink href={`/admin/cempionati/${entry.championshipId}`}>{entry.championshipName}</TextLink></td>
              <td className="p-4 font-semibold text-fg"><TextLink href={`/admin/cempionati/pieteikums/${entry.entryId}?tab=pieteikums`}>{entry.entryName}</TextLink></td>
              <td className="p-4 text-fg-subtle">{entry.number ?? "—"}</td>
              <td className="p-4 text-fg-subtle">{entry.position ?? "—"}</td>
            </tr>
          ))}
          {entries.length === 0 && (
            <tr>
              <td colSpan={5} className="p-8 text-center text-fg-subtle">Spēlētājs nav nevienā pieteikumā.</td>
            </tr>
          )}
        </tbody>
      </table>
    </TableScroll>
  );
}

async function PlayerStatistics({ playerId, canExport }: { playerId: number; canExport: boolean }) {
  const [rows, coachRows] = await Promise.all([loadPlayerHistory(playerId), loadPlayerCoachHistory(playerId)]);
  if (rows.length === 0 && coachRows.length === 0) return <p className="text-sm text-fg-subtle">Spēlētājs vēl nav nevienas aizvadītas spēles protokolā.</p>;
  return (
    <div className="flex flex-col gap-6">
      {canExport && rows.length > 0 && <p><CsvExportLink href={`/admin/speletaji/${playerId}/statistika/csv`} /></p>}
      <PlayerHistory rows={rows} playerId={playerId} />
      <CoachHistory rows={coachRows} />
    </div>
  );
}

/** The games whose lineup or protocol names the player, newest first. */
async function PlayerGames({ playerId }: { playerId: number }) {
  const { games, entries } = await loadPlayerEntriesAndGames(playerId);
  return (
    <>
    {entries.length > 0 && (
      <p className="mb-4 flex flex-wrap gap-3 text-sm text-fg-subtle">
        Statistika:
        {entries.map((entry) => (
          <TextLink key={entry.id} href={`/admin/cempionati/pieteikums/${entry.entryId}/statistika/${playerId}`}>
            {entry.seasonName} · {entry.championshipName} · {entry.entryName}
          </TextLink>
        ))}
      </p>
    )}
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
              <td className="p-4 text-fg-subtle">{formatFullDate(game.date)}, {game.startTime}</td>
              <td className="p-4 text-fg">
                <TextLink href={`/admin/speles/${game.id}`} className={GAME_TITLE_WRAP_CLASS}>{keepNumberWithName(`${game.home} — ${game.away}`)}</TextLink>
                {GAME_STATUS_NOTES[game.status] && <span className="ml-2 text-xs text-fg-subtle">{GAME_STATUS_NOTES[game.status]}</span>}
              </td>
              <td className="p-4 text-fg-subtle">{game.score ?? "—"}</td>
              <td className="p-4 text-fg-subtle">
                {[game.inLineup ? "sastāvā" : null, ...game.events.map((kind) => EVENT_LABELS[kind] ?? kind)].filter(Boolean).join(", ")}
              </td>
            </tr>
          ))}
          {games.length === 0 && (
            <tr>
              <td colSpan={4} className="p-8 text-center text-fg-subtle">Spēlētājs nav nevienas spēles protokolā.</td>
            </tr>
          )}
        </tbody>
      </table>
    </TableScroll>
    </>
  );
}
