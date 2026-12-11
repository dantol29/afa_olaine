"use client";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { PersonPhoto } from "@/components/admin/person-photo";
import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { HelpTip } from "@/components/admin/help-tip";
import { handleImageInputChange } from "@/lib/client-image-resize";
import { type PersonStatus, STATUS_LABELS } from "@/lib/club-labels";
import { MAX_BODY_LENGTH } from "@/lib/content-limits";

import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { createStaff, updateStaff } from "../actions";
import { type PlayerChoice, PlayerPicker } from "./player-picker";

type Person = {
  id: number;
  name: string;
  /** As typed: "DD.MM.GGGG.", empty when unknown. */
  birthdate: string;
  photoUrl: string | null;
  description: string;
  status: PersonStatus;
  isVisible: boolean;
  playerId: number | null;
  linkedPlayer: { id: number; name: string; birthdate: string } | null;
  playerMismatch: { nameDiffers: boolean; birthdateDiffers: boolean } | null;
};

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const STATUSES: PersonStatus[] = ["active", "former", "external"];

export function StaffForm(
  props: { mode: "create"; players: PlayerChoice[] } | { mode: "edit"; person: Person; players: PlayerChoice[] },
) {
  const action = props.mode === "create" ? createStaff : updateStaff.bind(null, props.person.id);
  const person = props.mode === "edit" ? props.person : null;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: person ? "edit" : "create",
    title: person ? `Saglabāt cilvēku „${person.name}”?` : "Izveidot cilvēku?",
    effects: person ? (changes) => siteEffectLines("staff", changes) : NEW_RECORD_EFFECTS.staff,
  });
  const mismatch = person?.playerMismatch;

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-2xl">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauns vadības cilvēks</h1>}

      {mismatch && person?.linkedPlayer && (
        <p role="status" className="mb-4 rounded-lg bg-club-gray-light px-3 py-2 text-sm text-club-navy">
          Saistītajam spēlētājam {mismatch.nameDiffers && <>ir cits vārds ({person.linkedPlayer.name})</>}
          {mismatch.nameDiffers && mismatch.birthdateDiffers && " un "}
          {mismatch.birthdateDiffers && <>cits dzimšanas datums ({person.linkedPlayer.birthdate})</>}. Pārbaudiet, vai tas ir tas pats cilvēks.
        </p>
      )}

      <label className="block text-sm font-semibold text-club-navy">
        Vārds, uzvārds
        <input type="text" name="name" required defaultValue={person?.name ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Dzimšanas datums (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="staff.birthdate" label="Dzimšanas datums" /></span>
        <input type="text" name="birthdate" inputMode="numeric" placeholder="DD.MM.GGGG." defaultValue={person?.birthdate ?? ""} className={FIELD_CLASS} />
      </label>

      <div className="mt-4 flex gap-4">
        <label className="block flex-1 text-sm font-semibold text-club-navy">
          <span className="whitespace-nowrap">Statuss <HelpTip topic="staff.status" label="Statuss" /></span>
          <select name="status" required defaultValue={person?.status ?? "active"} className={FIELD_CLASS}>
            {STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
          </select>
        </label>
        <label className="mt-7 flex flex-1 items-center gap-2 text-sm font-semibold text-club-navy">
          <input type="checkbox" name="isVisible" defaultChecked={person?.isVisible ?? true} />
          <span>Rādīt <span className="whitespace-nowrap">mājaslapā <HelpTip topic="staff.visible" label="Rādīt mājaslapā" /></span></span>
        </label>
      </div>

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy">Foto (nav obligāts)</span>
        {person?.photoUrl && (
          <PersonPhoto src={person.photoUrl} name={person.name} size="card" className="mt-1.5" />
        )}
        <input
          type="file"
          onChange={handleImageInputChange}
          name="photo"
          data-change-label="Foto"
          accept="image/*"
          className="mt-1.5 block w-full text-sm text-club-navy file:mr-3 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-club-navy hover:file:bg-slate-200"
        />
        {person?.photoUrl && (
          <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
            <input type="checkbox" name="removePhoto" />
            Noņemt foto
          </label>
        )}
        <p className="mt-1 text-xs text-slate-400">Aizstājot vai noņemot foto, fails netiek dzēsts — to var izmantot citur.</p>
      </div>

      <div className="mt-4 text-sm font-semibold text-club-navy">
        Apraksts (nav obligāts)
        <RichTextEditor name="description" label="Apraksts" defaultValue={person?.description ?? ""} maxLength={MAX_BODY_LENGTH} />
        <span className="mt-1 block text-xs font-normal text-slate-400">Licenci un pieredzi raksta šeit; tas tiek rādīts profilā.</span>
      </div>

      <PlayerPicker players={props.players} initialId={person?.playerId ?? null} />

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={person ? "Saglabāt" : "Izveidot cilvēku"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
