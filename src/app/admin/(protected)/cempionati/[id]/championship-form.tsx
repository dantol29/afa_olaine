"use client";

import Image from "next/image";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import type { FieldChange } from "@/components/admin/form-changes";
import { ImageUploadField } from "@/components/admin/image-upload";
import { MainChangeWarning } from "@/components/admin/main-change-warning";
import { SaveButton } from "@/components/admin/save-button";
import { HelpTip } from "@/components/admin/help-tip";
import { PLAYERS_PER_SIDE } from "@/lib/club-labels";
import { MAX_PERIOD_MINUTES, MAX_PERIODS } from "@/lib/record-limits";
import type { MainChange } from "@/lib/rules/home-championship";

import { siteEffectLines } from "@/lib/admin-site-effects";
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
  isScoreless: boolean;
};
type SeasonChoice = { id: number; name: string; sportName: string };
type LogoChoice = { id: number; url: string; usedBy: string[] };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const LOGO_SIZE = 96;

/** «Aktuāls» taken off or «Draudzības spēles» ticked: the championship can no longer be the homepage's main one. */
const dropsOut = (changes: FieldChange[]) => changes.some((change) =>
  (change.name === "isCurrent" && change.values.length === 0) || (change.name === "isFriendly" && change.values.length > 0));

export function ChampionshipForm(
  props: { logos: LogoChoice[] } & (
    | { mode: "create"; seasons: SeasonChoice[]; seasonId: number | null }
    | {
      mode: "edit"; championship: Championship; seasons: SeasonChoice[]; hasGames: boolean;
      /** The homepage's main championship if this one could no longer be it; null when nothing would change. */
      mainIfDropped: MainChange | null;
    }
  ),
) {
  const action = props.mode === "create" ? createChampionship : updateChampionship.bind(null, props.championship.id);
  const championship = props.mode === "edit" ? props.championship : null;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: championship ? "edit" : "create",
    title: championship ? `Saglabāt čempionātu „${championship.name}”?` : "Izveidot čempionātu?",
    effects: championship ? (changes) => siteEffectLines("championship", changes) : undefined,
    extra: (changes) => props.mode === "edit" && props.mainIfDropped && dropsOut(changes) && <MainChangeWarning change={props.mainIfDropped} />,
  });
  const seasonId = championship?.seasonId ?? (props.mode === "create" ? props.seasonId : null);
  const otherLogos = props.logos.filter((logo) => logo.url !== championship?.logoUrl);

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-md">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauns čempionāts</h1>}

      <label className="block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" name="name" required placeholder="U-15 pavasaris" defaultValue={championship?.name ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        <span className="whitespace-nowrap">Sezona <HelpTip topic="championship.season" label="Sezona" /></span>
        <select name="seasonId" required defaultValue={seasonId ?? ""} className={FIELD_CLASS}>
          <option value="" disabled>Izvēlies...</option>
          {props.seasons.map((season) => <option key={season.id} value={season.id}>{season.sportName} · {season.name}</option>)}
        </select>
        {props.mode === "edit" && props.hasGames && (
          <span className="mt-1 block text-xs font-normal text-slate-400">Čempionātam ir spēles, tāpēc sezonu mainīt nevar.</span>
        )}
      </label>

      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-club-navy">Spēlētāju skaits laukumā (vienai <span className="whitespace-nowrap">komandai) <HelpTip topic="championship.playersPerSide" label="Spēlētāju skaits laukumā" /></span></legend>
        <div className="mt-1.5 flex flex-wrap gap-4">
          {[null, ...PLAYERS_PER_SIDE].map((value) => (
            <label key={value ?? "none"} className="flex items-center gap-2 text-sm text-club-navy">
              <input type="radio" name="playersPerSide" data-change-label="Spēlētāju skaits laukumā" value={value ?? ""} defaultChecked={(championship?.playersPerSide ?? null) === value} />
              {value ?? "nav norādīts"}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-400">Tikai informācijai: mājaslapa un ielāde šo skaitu neizmanto.</p>
      </fieldset>

      <div className="mt-4 flex gap-3">
        <label className="block flex-1 text-sm font-semibold text-club-navy">
          <span className="whitespace-nowrap">Puslaiki <HelpTip topic="championship.regulation" label="Puslaiki" /></span>
          <input type="number" name="periods" min={1} max={MAX_PERIODS} step={1} defaultValue={championship?.periods ?? ""} className={FIELD_CLASS} />
        </label>
        <label className="block flex-1 text-sm font-semibold text-club-navy">
          Minūtes puslaikā
          <input type="number" name="periodMinutes" min={1} max={MAX_PERIOD_MINUTES} step={1} defaultValue={championship?.periodMinutes ?? ""} className={FIELD_CLASS} />
        </label>
      </div>
      <p className="mt-1 text-xs text-slate-400">Pēc tiem aprēķina spēles beigas; spēlē var norādīt citu reglamentu.</p>

      <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isCurrent" data-change-label="Aktuāls" defaultChecked={championship?.isCurrent ?? true} />
        <span>Aktuāls (rādīt izvēlēs; vēsture paliek <span className="whitespace-nowrap">redzama) <HelpTip topic="championship.current" label="Aktuāls" /></span></span>
      </label>
      <p className="mt-1 text-xs text-slate-400">Ielādi šī atzīme neaptur — tam avotā ir «Ielādēt automātiski».</p>
      <label className="mt-2 flex items-center gap-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isFriendly" data-change-label="Draudzības spēles" defaultChecked={championship?.isFriendly ?? false} />
        <span>Draudzības spēles (vārti neieskaitās kopējā <span className="whitespace-nowrap">statistikā) <HelpTip topic="championship.friendly" label="Draudzības spēles" /></span></span>
      </label>
      <label className="mt-2 flex items-center gap-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isScoreless" data-change-label="Rezultātu neuzskaita" defaultChecked={championship?.isScoreless ?? false} />
        <span>Rezultātu neuzskaita (spēles bez rezultāta to <span className="whitespace-nowrap">negaida) <HelpTip topic="championship.scoreless" label="Rezultātu neuzskaita" /></span></span>
      </label>

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy">Logo (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="championship.logo" label="Logo" /></span></span>
        {championship?.logoUrl && (
          <Image src={championship.logoUrl} alt={championship.name} width={LOGO_SIZE} height={LOGO_SIZE} className="mt-1.5 size-24 object-contain" />
        )}
        <ImageUploadField name="logo" kind="logo" changeLabel="Logo" buttonLabel="Izvēlēties logo" />
        {otherLogos.length > 0 && (
          <fieldset className="mt-3">
            <legend className="text-sm text-club-navy">Vai izvēlies jau augšupielādētu (ja izvēlēts arī fails, ņem failu)</legend>
            <div className="mt-1.5 flex flex-wrap items-end gap-4">
              <label className="flex items-center gap-2 text-sm text-club-navy">
                <input type="radio" name="existingLogoId" value="" data-change-label="Logo" data-change-text="" defaultChecked />
                neizvēlēties
              </label>
              {otherLogos.map((logo) => {
                const name = logo.usedBy.join(", ") || "vēl nevienam";
                return (
                  <label key={logo.id} className="flex flex-col items-center gap-1 text-xs text-slate-500">
                    <Image src={logo.url} alt="" width={LOGO_SIZE} height={LOGO_SIZE} className="size-20 object-contain" />
                    <span className="flex max-w-32 items-center gap-1.5">
                      <input type="radio" name="existingLogoId" value={logo.id} data-change-label="Logo" data-change-text={`jau augšupielādēts (${name})`} />
                      {name}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        {championship?.logoUrl && (
          <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
            <input type="checkbox" name="removeLogo" />
            Noņemt logo
          </label>
        )}
        <p className="mt-1 text-xs text-slate-400">Aizstājot vai noņemot logo, fails netiek dzēsts — to var izmantot citur.</p>
      </div>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={championship ? "Saglabāt" : "Izveidot čempionātu"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
