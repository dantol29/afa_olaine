"use client";

import Image from "next/image";
import { useActionState } from "react";

import { useUnsavedChangesGuard } from "@/components/admin/unsaved-changes";
import { handleImageInputChange } from "@/lib/client-image-resize";
import { PLAYERS_PER_SIDE } from "@/lib/club-labels";

import { createChampionship, updateChampionship } from "../actions";

type Championship = {
  id: number;
  name: string;
  seasonId: number;
  logoUrl: string | null;
  playersPerSide: number | null;
  periods: number | null;
  periodMinutes: number | null;
  isCurrent: boolean;
  isFriendly: boolean;
  sortOrder: number | null;
};
type SeasonChoice = { id: number; name: string; sportName: string };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const LOGO_SIZE = 96;

export function ChampionshipForm(
  props:
    | { mode: "create"; seasons: SeasonChoice[]; seasonId: number | null }
    | { mode: "edit"; championship: Championship; seasons: SeasonChoice[]; hasGames: boolean },
) {
  const action = props.mode === "create" ? createChampionship : updateChampionship.bind(null, props.championship.id);
  const [state, formAction, pending] = useActionState(action, undefined);
  const unsavedFormRef = useUnsavedChangesGuard(pending, state);
  const championship = props.mode === "edit" ? props.championship : null;
  const seasonId = championship?.seasonId ?? (props.mode === "create" ? props.seasonId : null);

  return (
    <form ref={unsavedFormRef} action={formAction} className="max-w-md">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauns čempionāts</h1>}

      <label className="block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" name="name" required placeholder="U-15 pavasaris" defaultValue={championship?.name ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Sezona
        <select name="seasonId" required defaultValue={seasonId ?? ""} className={FIELD_CLASS}>
          <option value="" disabled>Izvēlies...</option>
          {props.seasons.map((season) => <option key={season.id} value={season.id}>{season.sportName} · {season.name}</option>)}
        </select>
        {props.mode === "edit" && props.hasGames && (
          <span className="mt-1 block text-xs font-normal text-slate-400">Čempionātam ir spēles, tāpēc sezonu mainīt nevar.</span>
        )}
      </label>

      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-club-navy">Spēlētāju skaits laukumā (vienai komandai)</legend>
        <div className="mt-1.5 flex flex-wrap gap-4">
          {[null, ...PLAYERS_PER_SIDE].map((value) => (
            <label key={value ?? "none"} className="flex items-center gap-2 text-sm text-club-navy">
              <input type="radio" name="playersPerSide" value={value ?? ""} defaultChecked={(championship?.playersPerSide ?? null) === value} />
              {value ?? "nav norādīts"}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-4 flex gap-3">
        <label className="block flex-1 text-sm font-semibold text-club-navy">
          Puslaiki
          <input type="number" name="periods" min={1} step={1} defaultValue={championship?.periods ?? ""} className={FIELD_CLASS} />
        </label>
        <label className="block flex-1 text-sm font-semibold text-club-navy">
          Minūtes puslaikā
          <input type="number" name="periodMinutes" min={1} step={1} defaultValue={championship?.periodMinutes ?? ""} className={FIELD_CLASS} />
        </label>
      </div>
      <p className="mt-1 text-xs text-slate-400">Pēc tiem aprēķina spēles beigas; spēlē var norādīt citu reglamentu.</p>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Secība sākumlapā
        <input type="number" name="sortOrder" step={1} defaultValue={championship?.sortOrder ?? ""} className={FIELD_CLASS} />
        <span className="mt-1 block text-xs font-normal text-slate-400">Mazāks skaitlis — augstāk; tukšs — aiz aizpildītajiem.</span>
      </label>

      <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isCurrent" defaultChecked={championship?.isCurrent ?? true} />
        Aktuāls (rādīt izvēlēs un „tagad notiek”; vēsture paliek redzama)
      </label>
      <label className="mt-2 flex items-center gap-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isFriendly" defaultChecked={championship?.isFriendly ?? false} />
        Draudzības spēles (vārti neieskaitās kopējā statistikā)
      </label>

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy">Logo (nav obligāts)</span>
        {championship?.logoUrl && (
          <Image src={championship.logoUrl} alt={championship.name} width={LOGO_SIZE} height={LOGO_SIZE} className="mt-1.5 size-24 object-contain" />
        )}
        <input
          type="file"
          onChange={handleImageInputChange}
          name="logo"
          accept="image/*"
          className="mt-1.5 block w-full text-sm text-club-navy file:mr-3 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-club-navy hover:file:bg-slate-200"
        />
        {championship?.logoUrl && (
          <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
            <input type="checkbox" name="removeLogo" />
            Noņemt logo
          </label>
        )}
        <p className="mt-1 text-xs text-slate-400">Aizstājot vai noņemot logo, fails netiek dzēsts — to var izmantot citur.</p>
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
