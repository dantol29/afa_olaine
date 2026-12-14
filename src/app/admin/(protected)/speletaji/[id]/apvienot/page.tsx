import { notFound } from "next/navigation";

import { TextLink } from "@/components/admin/text-link";
import { loadPlayerCard, loadRosterPlayerChoices } from "@/lib/admin-player-data";
import { requireAdmin } from "@/lib/admin-session";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { STATUS_LABELS } from "@/lib/club-labels";

import { mergePlayers, planPlayerMerge } from "../../actions";
import { PlayerMergeForm } from "./player-merge-form";

/** "Apvienot spēlētājus" from the card of the player that stays (A): pick the duplicate (B), check, merge. */
export default async function AdminPlayerMergePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const playerId = Number(id);
  if (!Number.isSafeInteger(playerId)) notFound();
  const [player, choices] = await Promise.all([loadPlayerCard(playerId), loadRosterPlayerChoices()]);
  if (!player) notFound();

  return (
    <div>
      <p className="mb-2 text-sm">
        <TextLink href={`/admin/speletaji/${player.id}`} className="font-semibold text-club-navy">← {player.name}</TextLink>
      </p>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Apvienot spēlētājus</h1>
      <p className="mb-4 max-w-2xl text-sm text-slate-500">
        Paliek „{player.name}” ({formatIsoBirthdate(player.birthdate)}, {STATUS_LABELS[player.status]}). Izvēlieties otru ierakstu — tā paša cilvēka
        dublikātu: viņa sastāvi, spēles, vārti un varianti pāries uz šo spēlētāju, bet otrs ieraksts tiks dzēsts un viņa profila adrese mājaslapā vedīs uz šī spēlētāja profilu.
        Apvienot nevar atsaukt ar pogu; vēsture paliek žurnālā.
      </p>
      <PlayerMergeForm
        kept={{ id: player.id, name: player.name }}
        candidates={choices.filter((choice) => choice.id !== player.id)}
        plan={planPlayerMerge.bind(null, player.id)}
        merge={mergePlayers.bind(null, player.id)}
      />
    </div>
  );
}
