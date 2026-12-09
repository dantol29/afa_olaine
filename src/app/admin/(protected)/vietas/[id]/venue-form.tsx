"use client";

import { useActionState } from "react";

import { useUnsavedChangesGuard } from "@/components/admin/unsaved-changes";

import { createVenue, updateVenue } from "../actions";

type Venue = { id: number; name: string; address: string | null };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function VenueForm(props: { mode: "create" } | { mode: "edit"; venue: Venue }) {
  const action = props.mode === "create" ? createVenue : updateVenue.bind(null, props.venue.id);
  const [state, formAction, pending] = useActionState(action, undefined);
  const unsavedFormRef = useUnsavedChangesGuard(pending, state);
  const venue = props.mode === "edit" ? props.venue : null;

  return (
    <form ref={unsavedFormRef} action={formAction} className="max-w-md">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauna vieta</h1>}

      <label className="block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" name="name" required placeholder="Olaines pilsētas stadions" defaultValue={venue?.name ?? ""} className={FIELD_CLASS} />
        <span className="mt-1 block text-xs font-normal text-slate-400">
          Pamatlaukums un rezerves laukums ir dažādas vietas. Citas rakstības pievieno kā variantus.
        </span>
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Adrese (nav obligāta)
        <input type="text" name="address" defaultValue={venue?.address ?? ""} className={FIELD_CLASS} />
      </label>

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
