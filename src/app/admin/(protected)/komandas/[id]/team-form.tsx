"use client";

import Image from "next/image";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { HelpTip } from "@/components/admin/help-tip";
import { handleImageInputChange } from "@/lib/client-image-resize";
import { GENDER_LABELS, type TeamGender } from "@/lib/club-labels";

import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { createTeam, updateTeam } from "../actions";

type Team = {
  id: number;
  name: string;
  sportId: number;
  gender: TeamGender;
  sort: number;
  isActive: boolean;
  isMain: boolean;
  groupPhotoUrl: string | null;
};
type SportOption = { id: number; name: string };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function TeamForm(
  props: { mode: "create"; sportOptions: SportOption[] } | { mode: "edit"; team: Team; sportOptions: SportOption[] },
) {
  const action = props.mode === "create" ? createTeam : updateTeam.bind(null, props.team.id);
  const team = props.mode === "edit" ? props.team : null;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: team ? "edit" : "create",
    title: team ? `Saglabāt komandu „${team.name}”?` : "Izveidot komandu?",
    effects: team ? (changes) => siteEffectLines("team", changes) : NEW_RECORD_EFFECTS.team,
  });
  // A mixed team keeps its value; new teams are men's or women's.
  const genders: TeamGender[] = team?.gender === "mixed" ? ["male", "female", "mixed"] : ["male", "female"];

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-md">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauna komanda</h1>}

      <label className="block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" name="name" required placeholder="U15" defaultValue={team?.name ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Sporta veids
        <select name="sportId" required defaultValue={team?.sportId ?? ""} className={FIELD_CLASS}>
          <option value="" disabled>Izvēlies...</option>
          {props.sportOptions.map((sport) => <option key={sport.id} value={sport.id}>{sport.name}</option>)}
        </select>
      </label>

      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-club-navy"><span className="whitespace-nowrap">Dzimums <HelpTip topic="team.gender" label="Dzimums" /></span></legend>
        <div className="mt-1.5 flex gap-4">
          {genders.map((gender) => (
            <label key={gender} className="flex items-center gap-2 text-sm text-club-navy">
              <input type="radio" name="gender" value={gender} required defaultChecked={(team?.gender ?? "male") === gender} />
              {GENDER_LABELS[gender]}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-400">Tikai informācijai: mājaslapā to nerāda.</p>
      </fieldset>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        <span className="whitespace-nowrap">Secība <HelpTip topic="team.sort" label="Secība" /></span>
        <input type="number" name="sort" step={1} defaultValue={team?.sort ?? 0} className={FIELD_CLASS} />
        <span className="mt-1 block text-xs font-normal text-slate-400">Mazāks skaitlis — augstāk sarakstos un filtros.</span>
      </label>

      <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isActive" data-change-label="Aktīva" defaultChecked={team?.isActive ?? true} />
        <span>Aktīva (rādīt <span className="whitespace-nowrap">mājaslapā) <HelpTip topic="team.active" label="Aktīva" /></span></span>
      </label>
      {team?.isMain && (
        <p className="mt-1.5 text-xs text-slate-400">
          Šī ir sporta veida pamatkomanda; to var padarīt neaktīvu tikai pēc tam, kad sadaļā Sezonas izvēlēta cita.
        </p>
      )}

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy">Komandas foto (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="team.photo" label="Komandas foto" /></span></span>
        {team?.groupPhotoUrl && (
          <Image
            src={team.groupPhotoUrl}
            alt={team.name}
            width={240}
            height={135}
            className="mt-1.5 aspect-video w-60 rounded-lg bg-club-gray-light object-contain"
          />
        )}
        <input
          type="file"
          onChange={handleImageInputChange}
          name="photo"
          data-change-label="Komandas foto"
          accept="image/*"
          className="mt-1.5 block w-full text-sm text-club-navy file:mr-3 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-club-navy hover:file:bg-slate-200"
        />
        {team?.groupPhotoUrl && (
          <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
            <input type="checkbox" name="removePhoto" />
            Noņemt foto
          </label>
        )}
        <p className="mt-1 text-xs text-slate-400">Aizstājot vai noņemot foto, fails netiek dzēsts — to var izmantot citur.</p>
      </div>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={team ? "Saglabāt" : "Izveidot komandu"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
