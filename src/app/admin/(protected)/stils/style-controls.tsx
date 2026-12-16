"use client";

import { useState } from "react";

import { PRIMARY_BUTTON, QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { AdminLink } from "@/components/admin/admin-link";
import { ADD_BUTTON_CLASS } from "@/components/admin/collected-editor";
import { DateField } from "@/components/admin/date-field";
import { DeleteAction } from "@/components/admin/delete-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { FilterSubmitButton } from "@/components/admin/filter-submit-button";
import { CopyFormButton, CopyRowLink } from "@/components/admin/form-copy";
import { GamePageRowLink, GamePageTextLink } from "@/components/admin/game-page-link";
import { GalleryEditor } from "@/components/admin/gallery-editor";
import { HelpTip } from "@/components/admin/help-tip";
import { ImageUploadField } from "@/components/admin/image-upload";
import { MovedNote, MoveButtons, PlaceNumber } from "@/components/admin/move-buttons";
import { QuickScoreForm } from "@/components/admin/quick-score-form";
import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { SaveButton } from "@/components/admin/save-button";
import { Busy, Spinner } from "@/components/admin/spinner";
import { CharCounter } from "@/components/admin/char-counter";
import { SuggestInput } from "@/components/admin/suggest-input";
import { FinishButton } from "@/components/admin/sync/finish-button";
import { RunButton } from "@/components/admin/sync/run-button";
import { TextLink } from "@/components/admin/text-link";
import { TimeSelect } from "@/components/admin/time-select";

import { PLACEHOLDER_PHOTOS } from "./placeholder";
import { Section, Specimen } from "./section";

const SAMPLE_GALLERY = [
  { id: -1, src: PLACEHOLDER_PHOTOS[0], caption: "Komanda pirms spēles" },
  { id: -2, src: PLACEHOLDER_PHOTOS[1], caption: "" },
  { id: -3, src: PLACEHOLDER_PHOTOS[2], caption: "Līdzjutēji tribīnē" },
];

// Buttons and fields. The class strings without a shared constant are the ones real admin pages write.

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg outline-none focus:border-brand";
const DANGER_BUTTON = "rounded-lg bg-danger-solid px-4 py-2 text-sm font-semibold text-white transition hover:bg-danger-solid-hover disabled:opacity-50";

const nothing = () => {};
const answerNothing = async () => undefined;

export function StyleControls() {
  const [date, setDate] = useState("2026-12-12");
  const [time, setTime] = useState("18:30");
  const [place, setPlace] = useState("Olaines stadions");
  const [name, setName] = useState("Parauga nosaukums");
  return (
    <>
      <Section id="buttons" title="Pogas">
        <p className="text-xs text-fg-subtle">Izmēri: veidlapu, filtru un logu lauki un pogas ir 36 px augsti, tabulu un sarakstu rindu pogas 28 px, ikonu pogas 32 px — jebkura platuma ekrānā, arī telefonā. Izņēmumi: pieteikšanās, sānjosla, kalendārs un lielās izvēles spēles veidlapā.</p>
        <Specimen name="Galvenā (oranža): parasta, neaktīva, aizņemta" source="components/admin/admin-dialog.tsx — PRIMARY_BUTTON; spinner.tsx — Busy">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={PRIMARY_BUTTON}>Saglabāt</button>
            <button type="button" disabled className={PRIMARY_BUTTON}>Saglabāt</button>
            <button type="button" disabled className={PRIMARY_BUTTON}><Busy>Saglabā…</Busy></button>
          </div>
        </Specimen>
        <Specimen name="Klusā: parasta, neaktīva" source="components/admin/admin-dialog.tsx — QUIET_BUTTON">
          <div className="flex flex-wrap gap-3">
            <button type="button" className={QUIET_BUTTON}>Atcelt</button>
            <button type="button" disabled className={QUIET_BUTTON}>Atcelt</button>
          </div>
        </Specimen>
        <Specimen name="Bīstama darbība logā" source="components/admin/confirm-dialog.tsx — danger">
          <div className="flex flex-wrap gap-3">
            <button type="button" className={DANGER_BUTTON}>Dzēst</button>
            <button type="button" disabled className={DANGER_BUTTON}>Dzēst</button>
          </div>
        </Specimen>
        <Specimen name="Dzēšana (tīri sarkana): kartītē, tabulā, bloķēta" source="components/admin/delete-action.tsx">
          {/* Names above, each button centred in a cell as high as the usual one (36 px): the small one stands on the same line. */}
          <div className="grid grid-cols-[repeat(3,max-content)] items-start gap-x-10 gap-y-1 pb-8">
            {["kartītē", "tabulā", "bloķēta"].map((name) => <span key={name} className="text-xs text-fg-subtle">{name}</span>)}
            <div className="flex h-9 items-center"><DeleteAction action={answerNothing} title="Dzēst paraugu?" /></div>
            <div className="flex h-9 items-center"><DeleteAction compact action={answerNothing} title="Dzēst paraugu?" /></div>
            <div className="flex h-9 items-start overflow-visible"><DeleteAction action={answerNothing} title="Dzēst paraugu?" blocked="Ierakstam ir spēles" /></div>
          </div>
        </Specimen>
        <Specimen name="Saglabāšanas poga: parasta, aizņemta, bez izmaiņām" source="components/admin/save-button.tsx; disabled-reason.tsx">
          <div className="flex flex-wrap items-center gap-4">
            <SaveButton label="Saglabāt" pending={false} />
            <SaveButton label="Saglabāt" pending />
            <SaveButton label="Saglabāt" pending={false} disabledReason="Nav izmaiņu" />
            <DisabledReason text="Iemesls, kāpēc poga ir neaktīva" />
          </div>
        </Specimen>
        <Specimen name="Pievienot, filtrēt, palaist, pabeigt" source="collected-editor.tsx — ADD_BUTTON_CLASS; filter-submit-button.tsx; sync/run-button.tsx; sync/finish-button.tsx">
          <div className="flex flex-wrap items-center gap-3">
            <AdminLink href="/admin/stils" className="rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold hover:bg-brand-strong">+ Pievienot</AdminLink>
            <button type="button" className={ADD_BUTTON_CLASS}>+ Pievienot rindu</button>
            <FilterSubmitButton />
            <RunButton label="Palaist" action={async () => ({ ok: true, message: "" })} confirm={{ title: "Palaist?", text: "Paraugs." }} />
            <RunButton quiet label="Klusā palaišana" action={async () => ({ ok: true, message: "" })} confirm={{ title: "Palaist?", text: "Paraugs." }} />
            <FinishButton href="/admin/stils" left={0} unsaved={0} disabled={false} />
          </div>
        </Specimen>
        <Specimen name="Saites un sīkas pogas" source="text-link.tsx; form-copy.tsx; help-tip.tsx; spinner.tsx">
          {/* A grid: the five elements on one row, their names on the next, so nothing stands higher than its neighbour. */}
          <div className="grid grid-cols-[repeat(5,max-content)] items-center gap-x-8 gap-y-1 text-sm">
            <TextLink href="/admin/stils">Saite tekstā</TextLink>
            <CopyFormButton onClick={nothing} />
            <CopyRowLink href="/admin/stils" label="Paraugs" />
            <HelpTip topic="player.namesake" label="tāds pats vārds" />
            <Spinner />
            {["saite tekstā", "kopēt veidlapu", "kopēt rindu", "palīdzība", "ielāde"].map((name) => <span key={name} className="text-xs text-fg-subtle">{name}</span>)}
          </div>
        </Specimen>
        <Specimen name="Saites uz spēles lapu" source="components/admin/game-page-link.tsx">
          <div className="grid grid-cols-[repeat(2,max-content)] items-center gap-x-8 gap-y-1 text-sm">
            <GamePageRowLink gameId={-1} label="Paraugs" />
            <GamePageTextLink gameId={-1} />
            <span className="text-xs text-fg-subtle">spēļu saraksta rinda</span>
            <span className="text-xs text-fg-subtle">spēles kartīte</span>
          </div>
        </Specimen>
        <Specimen name="Secība ar bultiņām" source="components/admin/move-buttons.tsx">
          {/* The rows of a list: the number at the left, the arrows just before the delete button. */}
          <ul className="flex max-w-md flex-col divide-y divide-line text-sm">
            {[{ place: 1, isFirst: true, isLast: false }, { place: 2, isFirst: false, isLast: false }, { place: 3, isFirst: false, isLast: true }].map(({ place, isFirst, isLast }) => (
              <li key={place} className="flex items-center justify-between gap-3 py-2">
                <span><PlaceNumber place={place} />{place === 2 && <MovedNote place={2} was={4} />}</span>
                <DeleteAction compact before={<MoveButtons label={`Paraugs ${place}`} isFirst={isFirst} isLast={isLast} onMove={nothing} />} action={async () => undefined} title="Dzēst paraugu?" />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-fg-subtle">Sarakstā ar vienu rindu bultiņu nav:</p>
          <div className="flex max-w-md items-center justify-between gap-3 text-sm">
            <PlaceNumber place={1} />
            <DeleteAction compact before={<MoveButtons label="Viens" isFirst isLast onMove={nothing} />} action={async () => undefined} title="Dzēst paraugu?" />
          </div>
        </Specimen>
      </Section>

      <Section id="fields" title="Lauki, izvēlnes un ķekši">
        <Specimen name="Teksts, izvēlne, garš teksts" source="admin lapu FIELD_CLASS; globals.css — .admin-main input, select, textarea">
          <div className="flex flex-col gap-3">
            <label className="block text-sm font-semibold text-fg">Nosaukums<input type="text" defaultValue="Parauga nosaukums" className={FIELD_CLASS} /></label>
            <label className="block text-sm font-semibold text-fg">Tukšs lauks<input type="text" placeholder="Ieraksti…" className={FIELD_CLASS} /></label>
            <label className="block text-sm font-semibold text-fg">Statuss
              <select defaultValue="1" className={FIELD_CLASS}><option value="1">aktīvs</option><option value="2">bijušais</option></select>
            </label>
            <label className="block text-sm font-semibold text-fg">Apraksts<textarea defaultValue="Parauga teksts." rows={3} className={FIELD_CLASS} /></label>
            <label className="block text-sm font-semibold text-fg">Slēgta izvēle
              <select disabled defaultValue="1" className={`${FIELD_CLASS} disabled:opacity-60`}><option value="1">Futbols</option></select>
              <span className="mt-1 block text-xs font-normal text-fg-subtle">Zem lauka pasaka, kāpēc to nevar mainīt.</span>
            </label>
          </div>
        </Specimen>
        <Specimen name="Ķekši un izvēles pogas" source="globals.css — .admin-theme input[type=checkbox|radio]">
          <div className="flex flex-wrap gap-5 text-sm font-semibold text-fg">
            <label className="flex items-center gap-2"><input type="checkbox" defaultChecked />Atzīmēts</label>
            <label className="flex items-center gap-2"><input type="checkbox" />Neatzīmēts</label>
            <label className="flex items-center gap-2"><input type="checkbox" disabled />Neaktīvs</label>
            <label className="flex items-center gap-2"><input type="radio" name="paraugs" defaultChecked />Izvēlēts</label>
            <label className="flex items-center gap-2"><input type="radio" name="paraugs" />Neizvēlēts</label>
          </div>
        </Specimen>
        <Specimen name="Datums, laiks, lauks ar ieteikumiem" source="date-field.tsx; time-select.tsx; suggest-input.tsx">
          <div className="flex flex-col gap-3">
            <DateField label="Datums" value={date} onChange={setDate} />
            <TimeSelect name="paraugs-laiks" label="Laiks" value={time} onChange={setTime} />
            <SuggestInput name="paraugs-vieta" label="Vieta" value={place} onChange={setPlace} options={["Olaines stadions", "Sporta halle"]} />
          </div>
        </Specimen>
        <Specimen name="Atlikušo zīmju skaitītājs" source="components/admin/char-counter.tsx; suggest-input.tsx (maxChars)">
          <div className="flex flex-col gap-3">
            <SuggestInput name="paraugs-nosaukums" label="Nosaukums" value={name} onChange={setName} options={[]} maxChars={40} />
            <CharCounter value="Teksts, kas ir par daudz garš šim laukam" max={30} />
          </div>
        </Specimen>
        <Specimen name="Ātrais rezultāts" source="components/admin/quick-score-form.tsx">
          <QuickScoreForm action={answerNothing} game="AFA Olaine — Parauga komanda" />
        </Specimen>
        <Specimen name="Teksta redaktors" source="components/admin/rich-text-editor.tsx">
          <RichTextEditor name="paraugs" label="Teksts" defaultValue="<p>Parauga teksts.</p>" />
        </Specimen>
        <Specimen name="Galerijas redaktors (ziņas, pasākumi): pārvieto, noņem un atsauc, pievieno — paraugs neko nesaglabā" source="components/admin/gallery-editor.tsx">
          <GalleryEditor saved={SAMPLE_GALLERY} coverInputName="paraugs-vaks" coverName="vāks" />
        </Specimen>
        <Specimen name="Foto lauks: izvēle atver augšupielādes logu (logu atver pogas lapas augšā)" source="components/admin/image-upload.tsx">
          <ImageUploadField name="paraugs-foto" kind="person" changeLabel="Foto" />
        </Specimen>
        <Specimen name="Foto poga tabulas rindā (sastāvs)" source="components/admin/image-upload.tsx">
          <ImageUploadField name="paraugs-rindas-foto" kind="person" changeLabel="Foto" rowOf="Paraugs Spēlētājs" />
        </Specimen>
      </Section>
    </>
  );
}
