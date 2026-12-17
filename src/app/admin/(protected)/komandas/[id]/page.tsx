import { notFound } from "next/navigation";

import { AdminSwitch } from "@/components/admin/admin-switch";
import { GameLinesTable } from "@/components/admin/game-lines-table";
import { TableScroll } from "@/components/admin/table-scroll";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { RecordHistory } from "@/components/admin/record-history";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { teams } from "@/db/schema";
import { loadSportOptions, loadTeamCard, loadTeamLabels, loadTeamOptions, loadTeamPositions } from "@/lib/admin-club-data";
import { loadCopySeasonChoices, loadRosterMemberships, loadRosterPlayerChoices, loadTeamRoster } from "@/lib/admin-player-data";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { loadTeamGames } from "@/lib/admin-sports-data";
import { requireAdmin } from "@/lib/admin-session";
import { countTeamTabs } from "@/lib/admin-tab-counts";

import { rosterVersion } from "../roster-writes";
import { RosterEditor } from "./roster-editor";
import { TeamForm } from "./team-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "sastavs", label: "Sastāvs" },
  { key: "vadiba", label: "Vadība" },
  { key: "speles", label: "Spēles" },
  { key: "vesture", label: "Vēsture" },
] as const;

export default async function AdminTeamCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; sezona?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { tab, sezona }] = await Promise.all([params, searchParams]);
  const sportOptions = await loadSportOptions();

  if (id === "new") return <TeamForm mode="create" sportOptions={sportOptions} />;

  const teamId = Number(id);
  if (!Number.isSafeInteger(teamId)) notFound();
  const team = await loadTeamCard(teamId);
  if (!team) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";
  const counted = await countTeamTabs(team.id, team.sportId, Number(sezona) || null);
  const games = await loadTeamGames(team.id);

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-fg">{team.name}</h1>
      <p className="mb-4 text-sm text-fg-subtle">
        {team.sportName}
        {team.isMain && <> · <span className="whitespace-nowrap">Pamatkomanda <HelpTip topic="team.main" label="Pamatkomanda" /></span></>}
        {!team.isActive && " · neaktīva"}
      </p>
      <AdminTabs
        active={active}
        tabs={TABS.map((candidate) => ({
          ...candidate,
          href: `/admin/komandas/${team.id}?tab=${candidate.key}`,
          count: candidate.key === "sastavs" ? counted.roster : candidate.key === "vadiba" ? counted.positions : candidate.key === "speles" ? games.length : undefined,
        }))}
      />
      {active === "pamati" && <TeamForm mode="edit" team={team} sportOptions={sportOptions} />}
      {active === "sastavs" && <TeamRoster teamId={team.id} sportId={team.sportId} requestedSeasonId={Number(sezona) || null} counts={counted.bySeason} />}
      {active === "vadiba" && <TeamStaff teamId={team.id} />}
      {active === "speles" && <GameLinesTable games={games} empty="Šai komandai vēl nav spēļu." />}
      {active === "vesture" && <RecordHistory card={{ table: "teams", key: String(team.id) }} rows={await loadRecordHistory(teams, team.id)} />}
    </div>
  );
}

/** The roster of one season: season links (current marked, a draft marked), then the editor. */
async function TeamRoster({ teamId, sportId, requestedSeasonId, counts }: { teamId: number; sportId: number; requestedSeasonId: number | null; counts: ReadonlyMap<number, number> }) {
  const [{ choices, season, rows }, players, teamOptions, labels, seasons] = await Promise.all([
    loadTeamRoster(teamId, sportId, requestedSeasonId),
    loadRosterPlayerChoices(),
    loadTeamOptions(),
    loadTeamLabels(),
    loadCopySeasonChoices(),
  ]);
  if (!season) {
    return (
      <p className="rounded-xl bg-surface p-8 text-center text-sm text-fg-subtle shadow-sm">
        Šim sporta veidam vēl nav nevienas sezonas. Sezonu pievieno sadaļā Sezonas.
      </p>
    );
  }
  const memberships = await loadRosterMemberships([...new Set([season.id, ...seasons.filter((choice) => choice.isCurrent).map((choice) => choice.id)])]);
  return (
    <div>
      <p className="mb-1 flex items-center gap-1 text-xs text-fg-subtle">Sezonas <HelpTip topic="teamRoster.seasons" label="Sezonas" /></p>
      <AdminSwitch
        label="Sezonas"
        active={season.id}
        items={choices.map((choice) => ({
          key: choice.id,
          label: choice.name,
          href: `/admin/komandas/${teamId}?tab=sastavs&sezona=${choice.id}`,
          count: counts.get(choice.id) ?? 0,
          note: (
            <>
              {choice.isCurrent && <span className="ml-1.5 text-xs font-normal text-brand">mājaslapā</span>}
              {choice.isDraft && <span className="ml-1.5 text-xs font-normal text-fg-subtle">melnraksts</span>}
            </>
          ),
        }))}
      />
      {season.isDraft && (
        <p className="mb-4 rounded-lg bg-field px-3 py-2 text-sm text-fg">
          Šī sezona vēl nav mājaslapā: tur rāda iepriekš izvēlētās sezonas sastāvu, līdz sezonu pārslēdz sadaļā Sezonas.
        </p>
      )}
      <RosterEditor
        key={season.id}
        teamId={teamId}
        seasonId={season.id}
        sportId={sportId}
        rows={rows.map((row) => ({ ...row, version: rosterVersion(row) }))}
        players={players}
        teams={teamOptions.map((team) => ({ id: team.id, label: labels.get(team.id) ?? team.name, sportId: team.sportId, isActive: team.isActive }))}
        seasons={seasons}
        memberships={memberships}
      />
    </div>
  );
}

/** People holding a position in this team; positions are added and removed on the person's card. */
async function TeamStaff({ teamId }: { teamId: number }) {
  const positions = await loadTeamPositions(teamId);
  return (
    <div>
      <TableScroll size="plain">
        <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-line-strong text-fg-subtle">
              <th className="p-4 font-semibold"><span className="whitespace-nowrap">Cilvēks <HelpTip topic="teamStaff.tab" label="Vadība" /></span></th>
              <th className="p-4 font-semibold">Loma</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((position) => (
              <tr key={position.id} className="border-b border-line last:border-0">
                <td className="p-4 font-semibold text-fg">
                  <TextLink href={`/admin/vadiba/${position.staffId}`} className={position.isVisible ? undefined : "text-fg-subtle"}>
                    {position.isVisible ? position.staffName : `${position.staffName} (slēpts)`}
                  </TextLink>
                </td>
                <td className="p-4 text-fg-subtle">{position.role.name}</td>
              </tr>
            ))}
            {positions.length === 0 && (
              <tr>
                <td colSpan={2} className="p-8 text-center text-fg-subtle">Šajā komandā vēl nav neviena amata.</td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
      <p className="mt-3 text-xs text-fg-subtle">Amatus pievieno un noņem cilvēka kartītē sadaļā Vadība.</p>
    </div>
  );
}
