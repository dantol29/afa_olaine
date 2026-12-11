"use client";

import Image from "next/image";
import { useState } from "react";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { CopyFormButton, CopyNotice, useFormCopy } from "@/components/admin/form-copy";
import { FormWithPreview } from "@/components/admin/form-preview";
import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { SuggestInput } from "@/components/admin/suggest-input";
import { TimeSelect } from "@/components/admin/time-select";
import { VenueLoad } from "@/components/admin/venue-load";
import { EventCard } from "@/components/event-card";
import { buildEventPreview } from "@/lib/admin-preview";
import { pickVenue, type VenueChoice } from "@/lib/admin-venue-choice";
import { DEFAULT_DURATION_MINUTES, defaultEndTime } from "@/lib/admin-time";
import { handleImageInputChange } from "@/lib/client-image-resize";
import { MAX_BODY_LENGTH } from "@/lib/content-limits";

import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { createEvent, updateEvent } from "../actions";
import { DateField } from "@/components/admin/date-field";
import { HelpTip } from "@/components/admin/help-tip";

export type EventFormValues = {
  title: string;
  date: string;
  /** Last day of a multi-day event; null for one day. */
  endDate: string | null;
  startTime: string;
  endTime: string;
  location: string;
  notes: string | null;
  /** Empty when the event belongs to no team. */
  teamIds: number[];
  /** Rich text shown on the event's page. */
  description: string | null;
  /** Main photo address. */
  image: string | null;
  /** Gallery photo addresses, in order. */
  gallery: string[];
};
type TeamOption = { id: number; name: string };
type TeamGroup = { sport: string; options: TeamOption[] };
/** Values used before, offered while typing, and the stripe the card preview draws. */
const FILE_INPUT_CLASS = "mt-1.5 block w-full text-sm text-club-navy file:mr-3 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-club-navy hover:file:bg-slate-200";

export type EventFormHints = { titles: string[]; venues: (VenueChoice & { id: number })[]; borderStripe: string };

export function EventForm(
  props: { teamOptions: TeamOption[]; teamGroups: TeamGroup[]; hints: EventFormHints } & (
    | { mode: "create"; copyOf?: EventFormValues }
    | { mode: "edit"; eventId: number; event: EventFormValues }
  ),
) {
  const copy = useFormCopy();
  const isCreate = props.mode === "create" || copy.isCopy;
  const isCopy = copy.isCopy || (props.mode === "create" && props.copyOf !== undefined);
  // An edit form can turn into a copy (a create) without losing what is typed: the same form then sends the create.
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(
    props.mode === "edit" && !copy.isCopy ? updateEvent.bind(null, props.eventId) : createEvent,
    {
      mode: isCreate ? "create" : "edit",
      title: props.mode === "edit" && !copy.isCopy ? `Saglabāt notikumu „${props.event.title}”?` : (data) => `Izveidot notikumu „${data.get("title")}”?`,
      effects: isCreate ? NEW_RECORD_EFFECTS.event : (changes) => siteEffectLines("event", changes),
    },
  );
  const event = props.mode === "edit" ? props.event : props.copyOf ?? null;
  // Photos belong to the saved event only; a copy (new event) starts without them.
  const savedPhotos = props.mode === "edit" && !copy.isCopy ? props.event : null;
  const savedImage = savedPhotos?.image ?? null;
  const savedGallery = savedPhotos?.gallery ?? [];
  const [title, setTitle] = useState(event?.title ?? "");
  const [date, setDate] = useState(event?.date ?? "");
  const [isMultiDay, setIsMultiDay] = useState(Boolean(event?.endDate));
  const [endDate, setEndDate] = useState(event?.endDate ?? "");
  const [startTime, setStartTime] = useState(event?.startTime ?? "");
  const [endTime, setEndTime] = useState(event?.endTime ?? "");
  const [location, setLocation] = useState(event?.location ?? "");
  const [teamIds, setTeamIds] = useState<number[]>(event?.teamIds ?? []);
  // The venue the typed place is in the directory; none means saving creates a new venue.
  const venue = pickVenue(props.hints.venues, location);
  const venueNames = props.hints.venues.map((option) => option.name);
  const preview = buildEventPreview(
    { title, date, endDate: isMultiDay ? endDate : "", startTime, endTime, location, teamIds },
    props.teamOptions,
  );
  // Picking a suggestion fires no input event, so it marks the form as edited here.
  const edit = (set: (value: string) => void) => (value: string) => {
    copy.markDirty();
    set(value);
  };

  function changeStartTime(value: string) {
    setStartTime(value);
    if (!endTime) setEndTime(defaultEndTime(value, DEFAULT_DURATION_MINUTES.event));
  }

  const CopyHeading = props.mode === "create" ? "h1" : "h2";

  const form = (
    <form ref={formRef} onSubmit={onSubmit} onInput={copy.markDirty} className="max-w-md">
      {/* A saved event's card has its own heading; a copy started on it is a new record and says so. */}
      {isCreate && <CopyHeading className="mb-6 text-2xl font-extrabold text-club-navy">Jauns notikums{isCopy ? " (kopija)" : ""}</CopyHeading>}
      {isCopy && <CopyNotice />}

      <SuggestInput name="title" label="Nosaukums" required value={title} onChange={edit(setTitle)} options={props.hints.titles} />

      <DateField name="date" label="Datums" required value={date} onChange={edit(setDate)} className="mt-4" />

      <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
        <input type="checkbox" checked={isMultiDay} onChange={(changeEvent) => setIsMultiDay(changeEvent.target.checked)} />
        <span>Vairākas <span className="whitespace-nowrap">dienas <HelpTip topic="event.dates" label="Vairākas dienas" /></span></span>
      </label>
      {isMultiDay && (
        <DateField
          name="endDate"
          label="Beigu datums"
          hint="Sākuma laiks ir pirmajā dienā, beigu laiks — pēdējā."
          required
          min={date || undefined}
          value={endDate}
          onChange={edit(setEndDate)}
          className="mt-2"
        />
      )}

      <div className="mt-4 flex gap-4">
        <TimeSelect name="startTime" label="Sākuma laiks" value={startTime} onChange={changeStartTime} />
        <TimeSelect name="endTime" label="Beigu laiks" value={endTime} onChange={setEndTime} />
      </div>

      <SuggestInput name="location" label="Vieta" help={<HelpTip topic="event.venue" label="Vieta" />} required value={location} onChange={edit(setLocation)} options={venueNames} className="mt-4" />
      {location.trim() && !venue && (
        <p className="mt-1 text-xs text-slate-500">Jauna vieta: saglabājot tā tiks pievienota vietu sarakstam.</p>
      )}
      <VenueLoad
        // Clashes are decided by the venue record; a new venue has no bookings yet.
        planned={{ kind: "event", location: venue?.name ?? location, venueId: venue?.id ?? null, date, startTime, endTime, endDate: isMultiDay && endDate && endDate !== date ? endDate : undefined }}
        excludeKey={props.mode === "edit" && !copy.isCopy ? `event-${props.eventId}` : undefined}
      />

      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-club-navy"><span className="whitespace-nowrap">Komandas <HelpTip topic="event.teams" label="Komandas" /></span></legend>
        <p className="text-xs text-slate-500">Nav obligātas. Notikumu bez komandām rāda visu komandu filtros un kalendāros; ar atzīmētām — tikai to.</p>
        {props.teamGroups.map((group) => (
          <div key={group.sport} role="group" aria-label={group.sport} className="mt-2">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-400">{group.sport}</span>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5">
              {group.options.map((team) => (
                <label key={team.id} className="flex items-center gap-2 text-sm text-club-navy">
                  <input
                    type="checkbox"
                    name="teamIds"
                    value={team.id}
                    checked={teamIds.includes(team.id)}
                    onChange={(changeEvent) =>
                      setTeamIds((current) => (changeEvent.target.checked ? [...current, team.id] : current.filter((id) => id !== team.id)))
                    }
                  />
                  {team.name}
                </label>
              ))}
            </div>
          </div>
        ))}
      </fieldset>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Piezīmes (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="event.notes" label="Piezīmes" /></span>
        <textarea
          name="notes"
          rows={3}
          defaultValue={event?.notes ?? ""}
          className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red"
        />
      </label>

      <div className="mt-4 text-sm font-semibold text-club-navy">
        Apraksts (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="event.description" label="Apraksts" /></span>
        <RichTextEditor
          name="description"
          label="Apraksts"
          placeholder="Ko dalībniekiem un vecākiem būtu jāzina par notikumu…"
          defaultValue={event?.description ?? ""}
          maxLength={MAX_BODY_LENGTH}
        />
        <span className="mt-1 block text-xs font-normal text-slate-400">Redzams notikuma lapā. Jauna rindkopa: Enter. Jauna rinda tajā pašā rindkopā: Shift + Enter.</span>
      </div>

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy">Galvenais attēls (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="event.image" label="Galvenais attēls" /></span></span>
        {/* A copy starts without photos: files are not copied. */}
        {savedImage && <Image src={savedImage} alt="" width={120} height={80} className="mt-1.5 h-20 w-32 rounded-lg bg-club-gray-light object-contain" />}
        <input type="file" onChange={handleImageInputChange} name="image" data-change-label="Galvenais attēls" accept="image/*" className={FILE_INPUT_CLASS} />
        {savedImage && (
          <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
            <input type="checkbox" name="removeImage" />
            Noņemt attēlu
          </label>
        )}
      </div>

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy">Galerija (nav <span className="whitespace-nowrap">obligāta) <HelpTip topic="content.gallery" label="Galerija" /></span></span>
        {savedGallery.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-2">
            {savedGallery.map((url) => <Image key={url} src={url} alt="" width={60} height={60} className="h-14 w-14 rounded-lg object-cover" />)}
          </div>
        )}
        <input type="file" onChange={handleImageInputChange} name="gallery" data-change-label="Galerija" accept="image/*" multiple className={FILE_INPUT_CLASS} />
        <p className="mt-1 text-xs text-slate-400">Jaunu attēlu augšupielāde aizstās esošos.</p>
        {savedGallery.length > 0 && (
          <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
            <input type="checkbox" name="removeGallery" />
            Noņemt esošos attēlus
          </label>
        )}
      </div>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={isCreate ? "Izveidot notikumu" : "Saglabāt"} {...saveButton} className="mt-6" />
      {dialog}
      {!isCreate && <CopyFormButton onClick={copy.startCopy} />}
    </form>
  );

  return <FormWithPreview form={form} preview={<EventCard event={preview} borderStripe={props.hints.borderStripe} />} />;
}
