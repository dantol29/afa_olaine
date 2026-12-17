"use client";

import { type ChangeEvent, type FormEvent, useEffect, useState } from "react";

import { useAdminForm } from "@/components/admin/admin-form";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useConfirmStep } from "@/components/admin/confirmed-action";
import { HelpTip } from "@/components/admin/help-tip";
import { type PersonStatus, STATUS_LABELS } from "@/lib/club-labels";
import { siteEffectLines } from "@/lib/admin-site-effects";

import { updatePlayersStatus } from "./actions";

/** The rows' checkboxes belong to this form by its id, so they can sit in the table outside it. */
const FORM_ID = "player-bulk-status";
const TICK_SELECTOR = `input[form="${FORM_ID}"][name="playerId"]`;
const STATUSES: PersonStatus[] = ["active", "former", "external"];

type Ticked = { id: string; name: string; status: PersonStatus };
type Asked = { form: HTMLFormElement; status: PersonStatus; players: Ticked[] };

const tickedPlayers = (): Ticked[] => Array.from(document.querySelectorAll<HTMLInputElement>(`${TICK_SELECTOR}:checked`))
  .map((box) => ({ id: box.value, name: box.dataset.name ?? "", status: box.dataset.status as PersonStatus }));

export function PlayerTick({ id, name, status }: { id: number; name: string; status: PersonStatus }) {
  return <input type="checkbox" form={FORM_ID} name="playerId" value={id} data-name={name} data-status={status} aria-label={`Atzīmēt: ${name}`} className="size-4" />;
}

/** Ticks or clears the rows the search has left in sight. */
export function TickAllPlayers() {
  const toggle = (event: ChangeEvent<HTMLInputElement>) => {
    const { checked } = event.currentTarget;
    const shown = Array.from(document.querySelectorAll<HTMLInputElement>(TICK_SELECTOR)).filter((box) => !box.closest("tr")?.hidden);
    for (const box of shown) box.checked = checked;
    shown[0]?.dispatchEvent(new Event("change", { bubbles: true }));
  };
  return <input type="checkbox" onChange={toggle} aria-label="Atzīmēt visus redzamos" className="size-4" />;
}

export function BulkStatus() {
  const { state, send, pending } = useAdminForm(updatePlayersStatus, { clear: true, onSaved: () => setTicked([]) });
  const step = useConfirmStep<Asked>(pending, state?.error);
  const [ticked, setTicked] = useState<Ticked[]>([]);

  useEffect(() => {
    const read = () => setTicked(tickedPlayers());
    document.addEventListener("change", read);
    return () => document.removeEventListener("change", read);
  }, []);

  const ask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = new FormData(form).get("status") as PersonStatus;
    step.ask({ form, status, players: tickedPlayers() });
  };
  const { asked } = step;
  const changing = asked?.players.filter((player) => player.status !== asked.status) ?? [];

  return (
    <>
      <form id={FORM_ID} onSubmit={ask} className="mb-3 flex flex-wrap items-end gap-3">
        <label className="block w-48 text-sm font-semibold text-fg">
          <span className="whitespace-nowrap">Statuss atzīmētajiem <HelpTip topic="player.status" label="Statuss" /></span>
          <select name="status" required defaultValue="" className="mt-1.5 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg outline-none focus:border-brand">
            <option value="" disabled>Izvēlies...</option>
            {STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
          </select>
        </label>
        <button type="submit" disabled={pending || ticked.length === 0} className="rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold transition hover:bg-brand-strong disabled:opacity-50">
          Mainīt statusu ({ticked.length})
        </button>
        {ticked.length === 0 && <span className="pb-2 text-xs text-fg-subtle">Atzīmējiet spēlētājus sarakstā.</span>}
      </form>
      <ConfirmDialog
        {...step.dialogState}
        title={asked ? `Uzlikt statusu „${STATUS_LABELS[asked.status]}”?` : ""}
        confirmLabel="Mainīt"
        confirmDisabled={changing.length === 0}
        siteEffects={asked ? siteEffectLines("player", [{ name: "status", label: "Statuss", before: "", after: STATUS_LABELS[asked.status], values: [asked.status], listed: true }]) : []}
        onConfirm={() => { if (asked) send(asked.form); }}
      >
        <p>{changing.length === 0 ? "Visiem atzīmētajiem šis statuss jau ir." : `Statuss mainīsies (${changing.length}):`}</p>
        <ul className="list-disc pl-5">
          {changing.map((player) => <li key={player.id}>{player.name} — {STATUS_LABELS[player.status]}</li>)}
        </ul>
      </ConfirmDialog>
    </>
  );
}
