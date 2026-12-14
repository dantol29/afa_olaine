"use client";

import { useState } from "react";

import { CharCounter } from "@/components/admin/char-counter";
import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { HelpTip } from "@/components/admin/help-tip";

import { siteEffectLines } from "@/lib/admin-site-effects";
import { MAX_EVENT_PLACE_LENGTH } from "@/lib/record-limits";
import { createVenue, updateVenue } from "../actions";

type Venue = { id: number; name: string; address: string | null };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function VenueForm(props: { mode: "create" } | { mode: "edit"; venue: Venue }) {
  const action = props.mode === "create" ? createVenue : updateVenue.bind(null, props.venue.id);
  const venue = props.mode === "edit" ? props.venue : null;
  const [name, setName] = useState(venue?.name ?? "");
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: venue ? "edit" : "create",
    title: venue ? `Saglabāt vietu „${venue.name}”?` : "Izveidot vietu?",
    effects: venue ? (changes) => siteEffectLines("venue", changes) : undefined,
  });

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-md">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauna vieta</h1>}

      <label className="block text-sm font-semibold text-club-navy">
        <span className="whitespace-nowrap">Nosaukums <HelpTip topic="venue.name" label="Nosaukums" /></span>
        <input type="text" name="name" required placeholder="Olaines pilsētas stadions" defaultValue={venue?.name ?? ""} onChange={(event) => setName(event.target.value)} aria-describedby="venue-name-counter" className={FIELD_CLASS} />
        <span className="mt-1 block text-xs font-normal text-slate-400">
          Pamatlaukums un rezerves laukums ir dažādas vietas. Citas rakstības pievieno kā variantus.
        </span>
      </label>
      <CharCounter id="venue-name-counter" value={name} max={MAX_EVENT_PLACE_LENGTH} />

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Adrese (nav <span className="whitespace-nowrap">obligāta) <HelpTip topic="venue.address" label="Adrese" /></span>
        <input type="text" name="address" defaultValue={venue?.address ?? ""} className={FIELD_CLASS} />
      </label>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={venue ? "Saglabāt" : "Izveidot vietu"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
