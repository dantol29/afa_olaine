"use client";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { MainChangeWarning } from "@/components/admin/main-change-warning";
import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { SaveButton } from "@/components/admin/save-button";
import { HelpTip } from "@/components/admin/help-tip";
import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { type SeasonChoice, seasonChangeWarning } from "@/lib/admin-season-warning";
import { MAX_BODY_LENGTH } from "@/lib/content-limits";
import type { MainChange } from "@/lib/rules/home-championship";

import { createSport, updateSport } from "../../actions";

type Sport = { id: number; key: string; name: string; description: string; mainTeamId: number | null; currentSeasonId: number | null };
type Option = { id: number; name: string };
type SeasonOption = SeasonChoice;

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function SportForm(
  props: { mode: "create"; teamOptions: Option[]; seasonOptions: SeasonOption[] }
    | {
      mode: "edit"; sport: Sport; teamOptions: Option[]; seasonOptions: SeasonOption[];
      /** By the picked main team ("" for none): the homepage's main championship after the save, where it would change. */
      mainIfTeam: Record<string, MainChange>;
    },
) {
  const action = props.mode === "create" ? createSport : updateSport.bind(null, props.sport.id);
  const sport = props.mode === "edit" ? props.sport : null;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: sport ? "edit" : "create",
    title: sport ? `Saglabāt sporta veidu „${sport.name}”?` : "Izveidot sporta veidu?",
    // Another current season changes whose rosters the site shows, which depends on the season picked.
    effects: sport
      ? (changes) => {
        const picked = changes.find((change) => change.name === "currentSeasonId");
        const season = props.seasonOptions.find((option) => String(option.id) === picked?.values[0]) ?? null;
        return [...(picked ? seasonChangeWarning(sport.currentSeasonId, season) ?? [] : []), ...siteEffectLines("sport", changes)];
      }
      : NEW_RECORD_EFFECTS.sport,
    extra: (changes) => {
      const picked = changes.find((change) => change.name === "mainTeamId");
      const main = picked && props.mode === "edit" ? props.mainIfTeam[picked.values[0] ?? ""] : undefined;
      return main && <MainChangeWarning change={main} />;
    },
  });

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-2xl">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauns sporta veids</h1>}

      {sport ? (
        <p className="text-sm text-slate-500">
          Atslēga: <span className="font-semibold text-club-navy">{sport.key}</span> (pēc izveides nemainās; pēc tās lapas atrod savu sporta <span className="whitespace-nowrap">veidu) <HelpTip topic="sport.key" label="Atslēga" /></span>
        </p>
      ) : (
        <label className="block text-sm font-semibold text-club-navy">
          <span className="whitespace-nowrap">Atslēga <HelpTip topic="sport.key" label="Atslēga" /></span>
          <input type="text" name="key" required placeholder="futsal" className={FIELD_CLASS} />
          <span className="mt-1 block text-xs font-normal text-slate-400">Mazie latīņu burti; pēc izveides mainīt nevar.</span>
        </label>
      )}

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" name="name" required placeholder="Futzāls" defaultValue={sport?.name ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Pamatkomanda (nav <span className="whitespace-nowrap">obligāta) <HelpTip topic="sport.mainTeam" label="Pamatkomanda" /></span>
        <select name="mainTeamId" defaultValue={sport?.mainTeamId ?? ""} className={FIELD_CLASS}>
          <option value="">—</option>
          {props.teamOptions.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
        </select>
        <span className="mt-1 block text-xs font-normal text-slate-400">Tikai šī sporta veida aktīvās komandas.</span>
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Sezona mājaslapā (nav <span className="whitespace-nowrap">obligāta) <HelpTip topic="sport.currentSeason" label="Sezona mājaslapā" /></span>
        <select name="currentSeasonId" defaultValue={sport?.currentSeasonId ?? ""} className={FIELD_CLASS}>
          <option value="">—</option>
          {props.seasonOptions.map((season) => <option key={season.id} value={season.id}>{season.name}</option>)}
        </select>
        <span className="mt-1 block text-xs font-normal text-slate-400">Mājaslapa rāda šīs sezonas sastāvus.</span>
      </label>

      <div className="mt-4 text-sm font-semibold text-club-navy">
        Sadaļas apraksts (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="sport.description" label="Sadaļas apraksts" /></span>
        <RichTextEditor name="description" label="Sadaļas apraksts" defaultValue={sport?.description ?? ""} enableTables maxLength={MAX_BODY_LENGTH} />
        <span className="mt-1 block text-xs font-normal text-slate-400">Tukšs apraksts — lapā apraksta bloka nav.</span>
      </div>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={sport ? "Saglabāt" : "Izveidot sporta veidu"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
