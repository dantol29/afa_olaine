"use client";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";

import { createEntry } from "../actions";

// "+ Pieteikums" on a championship's card: the name only; teams, variants, roster and connections are set on the
// entry's own card, which opens after saving.

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function NewEntryForm({ championshipId }: { championshipId: number }) {
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(createEntry.bind(null, championshipId), {
    mode: "create",
    title: (data) => `Izveidot pieteikumu „${data.get("name")}”?`,
  });
  return (
    <form ref={formRef} onSubmit={onSubmit} className="mt-4 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm">
      <label className="block min-w-48 flex-1 text-sm font-semibold text-club-navy">
        Jauns pieteikums
        <input type="text" name="name" required placeholder="AFA Olaine" className={FIELD_CLASS} />
      </label>
      <SaveButton label="+ Pievienot" {...saveButton} />
      {dialog}
      {state?.error && <p role="alert" className="w-full text-sm font-semibold text-club-red">{state.error}</p>}
    </form>
  );
}
