import { notFound } from "next/navigation";

import { AdminTabs } from "@/components/admin/admin-tabs";
import { AliasesEditor } from "@/components/admin/aliases-editor";
import { GameLinesTable } from "@/components/admin/game-lines-table";
import { RecordHistory } from "@/components/admin/record-history";
import { HelpTip } from "@/components/admin/help-tip";
import { staff } from "@/db/schema";
import { loadPlayerChoices, loadRoles, loadStaffCard, loadTeamOptions } from "@/lib/admin-club-data";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { loadStaffGames } from "@/lib/admin-sports-data";
import { requireAdmin } from "@/lib/admin-session";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { nameKey } from "@/lib/player-import";

import { addAlias, deleteAlias } from "../actions";
import { positionVersion } from "../staff-writes";
import { PositionsEditor } from "./positions-editor";
import { StaffForm } from "./staff-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "amati", label: "Amati" },
  { key: "speles", label: "Spēles" },
  { key: "varianti", label: "Vārda varianti" },
  { key: "vesture", label: "Vēsture" },
] as const;

/** Players for "tas pats spēlētājs": same-name players first, so the likely match is at hand. */
async function playerChoices(staffId: number | null, staffName: string) {
  const key = nameKey(staffName);
  const rows = (await loadPlayerChoices()).map((player) => ({
    id: player.id,
    name: player.name,
    birthdate: formatIsoBirthdate(player.birthdate),
    sameName: staffName !== "" && nameKey(player.name) === key,
    takenByOther: player.linkedStaffId !== null && player.linkedStaffId !== staffId,
  }));
  return [...rows.filter((row) => row.sameName), ...rows.filter((row) => !row.sameName)];
}

export default async function AdminStaffCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);

  if (id === "new") return <StaffForm mode="create" players={await playerChoices(null, "")} />;

  const staffId = Number(id);
  if (!Number.isSafeInteger(staffId)) notFound();
  const person = await loadStaffCard(staffId);
  if (!person) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";
  const games = await loadStaffGames(person.id);

  return (
    <div>
      <h1 className="mb-4 text-2xl font-extrabold text-fg">{person.name}</h1>
      <AdminTabs
        active={active}
        tabs={TABS.map((candidate) => ({
          ...candidate,
          href: `/admin/vadiba/${person.id}?tab=${candidate.key}`,
          count: candidate.key === "amati" ? person.positions.length : candidate.key === "speles" ? games.length : candidate.key === "varianti" ? person.aliases.length : undefined,
        }))}
      />
      {active === "pamati" && (
        <StaffForm
          mode="edit"
          person={{
            ...person,
            birthdate: person.birthdate ? formatIsoBirthdate(person.birthdate) : "",
            description: person.description ?? "",
            linkedPlayer: person.linkedPlayer && { ...person.linkedPlayer, birthdate: formatIsoBirthdate(person.linkedPlayer.birthdate) },
          }}
          players={await playerChoices(person.id, person.name)}
        />
      )}
      {active === "amati" && (
        <PositionsEditor
          staffId={person.id}
          positions={person.positions.map((position) => ({
            id: position.id, roleId: position.role.id, roleName: position.role.name,
            teamId: position.teamId, teamName: position.teamLabel, teamIsActive: position.teamIsActive,
            version: positionVersion({ roleId: position.role.id, teamId: position.teamId }),
          }))}
          roles={(await loadRoles()).map((role) => ({ id: role.id, name: role.name }))}
          teams={await loadTeamOptions()}
        />
      )}
      {active === "speles" && <GameLinesTable games={games} empty="Nevienā protokolā šī persona nav norādīta." />}
      {active === "varianti" && (
        <AliasesEditor help={<HelpTip topic="staff.aliases" label="Varianti" />} aliases={person.aliases} addAction={addAlias.bind(null, person.id)} deleteAction={deleteAlias} />
      )}
      {active === "vesture" && <RecordHistory card={{ table: "staff", key: String(person.id) }} rows={await loadRecordHistory(staff, person.id)} />}
    </div>
  );
}
