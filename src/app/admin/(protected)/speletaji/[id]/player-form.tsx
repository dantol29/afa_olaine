"use client";

import Image from "next/image";
import { useActionState } from "react";

import { useUnsavedChangesGuard } from "@/components/admin/unsaved-changes";
import { handleImageInputChange } from "@/lib/client-image-resize";
import { MIN_SHIRT_NUMBER, type PersonStatus, STATUS_LABELS } from "@/lib/club-labels";
import { positionOptions } from "@/lib/player-positions";

import { createPlayer, updatePlayer } from "../actions";

type Player = {
  id: number;
  name: string;
  /** As typed: "DD.MM.GGGG.". */
  birthdate: string;
  adminNote: string | null;
  nationality: string | null;
  photoUrl: string | null;
  number: number | null;
  position: string | null;
  status: PersonStatus;
  isVisible: boolean;
};

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const STATUSES: PersonStatus[] = ["active", "former", "external"];

export function PlayerForm(props: { mode: "create" } | { mode: "edit"; player: Player }) {
  const action = props.mode === "create" ? createPlayer : updatePlayer.bind(null, props.player.id);
  const [state, formAction, pending] = useActionState(action, undefined);
  const unsavedFormRef = useUnsavedChangesGuard(pending, state);
  const player = props.mode === "edit" ? props.player : null;

  return (
    <form ref={unsavedFormRef} action={formAction} className="max-w-2xl">
      {props.mode === "create" && (
        <>
          <h1 className="mb-2 text-2xl font-extrabold text-club-navy">Jauns spēlētājs</h1>
          <p className="mb-6 text-sm text-slate-500">Komanda nav vajadzīga: sastāvā spēlētāju pievieno komandas kartītē, cilnē Sastāvs.</p>
        </>
      )}

      <label className="block text-sm font-semibold text-club-navy">
        Vārds, uzvārds
        <input type="text" name="name" required defaultValue={player?.name ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Dzimšanas datums
        <input type="text" name="birthdate" required inputMode="numeric" placeholder="DD.MM.GGGG." defaultValue={player?.birthdate ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Administratora piezīme (nav obligāta)
        <textarea name="adminNote" rows={2} defaultValue={player?.adminNote ?? ""} className={FIELD_CLASS} />
        <span className="mt-1 block text-xs font-normal text-slate-400">
          Redzama tikai administrācijā; palīdz atšķirt vienādvārdiešus. Ja datums nav precīzs, ierakstiet „datums aptuvens”.
        </span>
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Pilsonība (nav obligāta)
        <input type="text" name="nationality" placeholder="Latvija" defaultValue={player?.nationality ?? ""} className={FIELD_CLASS} />
      </label>

      <div className="mt-4 flex gap-4">
        <label className="block flex-1 text-sm font-semibold text-club-navy">
          Galvenais numurs
          <input type="number" name="number" min={MIN_SHIRT_NUMBER} step={1} defaultValue={player?.number ?? ""} className={FIELD_CLASS} />
        </label>
        <label className="block flex-1 text-sm font-semibold text-club-navy">
          Galvenā pozīcija
          <select name="position" defaultValue={player?.position ?? ""} className={FIELD_CLASS}>
            <option value="">—</option>
            {positionOptions(player?.position).map((position) => <option key={position} value={position}>{position}</option>)}
          </select>
        </label>
      </div>
      <p className="mt-1 text-xs text-slate-400">Galvenais numurs un pozīcija ir profilā; komandas lapā — tie, kas ierakstīti komandas sastāvā.</p>

      <div className="mt-4 flex gap-4">
        <label className="block flex-1 text-sm font-semibold text-club-navy">
          Statuss
          <select name="status" required defaultValue={player?.status ?? "active"} className={FIELD_CLASS}>
            {STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
          </select>
        </label>
        <label className="mt-7 flex flex-1 items-center gap-2 text-sm font-semibold text-club-navy">
          <input type="checkbox" name="isVisible" defaultChecked={player?.isVisible ?? true} />
          Rādīt mājaslapā
        </label>
      </div>

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy">Galvenais foto (nav obligāts)</span>
        {player?.photoUrl && (
          <Image src={player.photoUrl} alt={player.name} width={90} height={120} className="mt-1.5 h-30 w-[90px] rounded-lg bg-club-gray-light object-contain object-bottom" />
        )}
        <input
          type="file"
          onChange={handleImageInputChange}
          name="photo"
          accept="image/*"
          className="mt-1.5 block w-full text-sm text-club-navy file:mr-3 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-club-navy hover:file:bg-slate-200"
        />
        {player?.photoUrl && (
          <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
            <input type="checkbox" name="removePhoto" />
            Noņemt foto
          </label>
        )}
        <p className="mt-1 text-xs text-slate-400">
          Ja galvenā foto nav, profilā rāda foto no komandas sastāva. Aizstājot vai noņemot foto, fails netiek dzēsts — to var izmantot citur.
        </p>
      </div>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <button
        type="submit"
        disabled={pending}
        className="mt-6 rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
      >
        {pending ? "Saglabā..." : "Saglabāt"}
      </button>
    </form>
  );
}
