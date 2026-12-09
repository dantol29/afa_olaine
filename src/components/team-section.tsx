import { getMainTeam } from "@/lib/public-team-data";

import { TeamRosterRail } from "./team-roster-rail";

export async function TeamSection() {
  const team = await getMainTeam();
  if (!team || team.players.length === 0) return null;

  return <TeamRosterRail players={team.players.map((player) => ({
    id: player.id,
    name: player.name,
    position: player.position ?? "Spēlētājs",
    number: player.number,
    imageUrl: player.photoUrl,
  }))} />;
}
