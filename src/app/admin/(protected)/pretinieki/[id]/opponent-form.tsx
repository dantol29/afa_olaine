"use client";

import Image from "next/image";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { HelpTip } from "@/components/admin/help-tip";
import { handleImageInputChange } from "@/lib/client-image-resize";

import { siteEffectLines } from "@/lib/admin-site-effects";
import { createOpponent, updateOpponent } from "../actions";

type Opponent = { id: number; name: string; sportName: string; logoUrl: string | null; logoSetter: "admin" | "sync" | "system" | null };
type SportOption = { id: number; name: string };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const LOGO_SIZE = 96;
const SETTER_LABELS: Record<NonNullable<Opponent["logoSetter"]>, string> = {
  admin: "Logo ielicis admins: ielāde to nemaina, tikai iesaka.",
  sync: "Logo ielikusi ielāde: tā to var atjaunot pati.",
  system: "Logo pārnests no iepriekšējās datubāzes.",
};

export function OpponentForm(
  props: { mode: "create"; sports: SportOption[]; sportId: number | null } | { mode: "edit"; opponent: Opponent },
) {
  const action = props.mode === "create" ? createOpponent : updateOpponent.bind(null, props.opponent.id);
  const opponent = props.mode === "edit" ? props.opponent : null;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: opponent ? "edit" : "create",
    title: opponent ? `Saglabāt pretinieku „${opponent.name}”?` : "Izveidot pretinieku?",
    effects: opponent ? (changes) => siteEffectLines("opponent", changes) : undefined,
  });

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-md">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauns pretinieks</h1>}

      <label className="block text-sm font-semibold text-club-navy">
        <span className="whitespace-nowrap">Nosaukums <HelpTip topic="opponent.name" label="Nosaukums" /></span>
        <input type="text" name="name" required defaultValue={opponent?.name ?? ""} className={FIELD_CLASS} />
      </label>

      {props.mode === "create" ? (
        <label className="mt-4 block text-sm font-semibold text-club-navy">
          Sporta <span className="whitespace-nowrap">veids <HelpTip topic="opponent.sport" label="Sporta veids" /></span>
          <select name="sportId" required defaultValue={props.sportId ?? ""} className={FIELD_CLASS}>
            <option value="" disabled>Izvēlies...</option>
            {props.sports.map((sport) => <option key={sport.id} value={sport.id}>{sport.name}</option>)}
          </select>
          <span className="mt-1 block text-xs font-normal text-slate-400">Futbola un futzāla komandas ir dažādi pretinieki; sporta veids vēlāk nemainās.</span>
        </label>
      ) : (
        <p className="mt-4 text-sm text-slate-500">Sporta veids: <span className="whitespace-nowrap">{opponent?.sportName} <HelpTip topic="opponent.sport" label="Sporta veids" /></span></p>
      )}

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy">Logo (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="opponent.logo" label="Logo" /></span></span>
        {opponent?.logoUrl && (
          <>
            <Image src={opponent.logoUrl} alt={opponent.name} width={LOGO_SIZE} height={LOGO_SIZE} className="mt-1.5 size-24 object-contain" />
            {opponent.logoSetter && <p className="mt-1 text-xs text-slate-500">{SETTER_LABELS[opponent.logoSetter]}</p>}
          </>
        )}
        <input
          type="file"
          onChange={handleImageInputChange}
          name="logo"
          data-change-label="Logo"
          accept="image/*"
          className="mt-1.5 block w-full text-sm text-club-navy file:mr-3 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-club-navy hover:file:bg-slate-200"
        />
        {opponent?.logoUrl && (
          <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
            <input type="checkbox" name="removeLogo" />
            Noņemt logo
          </label>
        )}
        <p className="mt-1 text-xs text-slate-400">Aizstājot vai noņemot logo, fails netiek dzēsts — to var izmantot citur.</p>
      </div>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={opponent ? "Saglabāt" : "Izveidot pretinieku"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
