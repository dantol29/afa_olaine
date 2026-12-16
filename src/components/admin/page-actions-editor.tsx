"use client";

import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useAnnounceInput } from "@/components/admin/form-changes";
import { HelpTip } from "@/components/admin/help-tip";
import { MoveButtons } from "@/components/admin/move-buttons";
import type { PageAction } from "@/lib/club-page-media";

const FIELD = "mt-1.5 w-full border border-line-strong px-3 py-2 text-sm";

export function PageActionsEditor({ initialActions }: { initialActions: PageAction[] }) {
  const [actions, setActions] = useState(() => initialActions.map((action, index) => ({ ...action, key: String(index) })));
  const value = JSON.stringify(actions.map(({ label, href, style, newTab }) => ({ label, href, style, newTab })));
  const input = useRef<HTMLInputElement>(null);
  useAnnounceInput(input, value);
  function update(key: string, patch: Partial<PageAction>) {
    setActions(current => current.map(action => action.key === key ? { ...action, ...patch } : action));
  }
  function move(index: number, offset: number) {
    setActions(current => {
      const next = [...current];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    });
  }
  return <fieldset className="mt-8 border-t border-line-strong pt-6">
    <legend className="px-1 text-base font-semibold">Darbību <span className="whitespace-nowrap">pogas <HelpTip topic="clubPage.buttons" label="Darbību pogas" /></span></legend>
    <p className="mb-4 text-sm text-fg-subtle">Pogas zem lapas teksta, piemēram, “Pieteikties” vai “Sazināties”.</p>
    <input ref={input} type="hidden" name="actionButtons" value={value} data-change-label="Pogas" data-change-kind="summary" data-change-text="pogas mainītas" />
    <div className="space-y-4">{actions.map((action, index) => <div key={action.key} className="border border-line-strong bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">Poga {index + 1}</span>
        <div className="flex items-center gap-2">
          <MoveButtons label={`Poga ${index + 1}`} isFirst={index === 0} isLast={index === actions.length - 1} onMove={(direction) => move(index, direction === "up" ? -1 : 1)} />
        <button type="button" onClick={() => setActions(current => current.filter(row => row.key !== action.key))} aria-label={`Noņemt ${index + 1}. pogu`} className="admin-delete grid size-control-md place-items-center"><Trash2 className="size-4" /></button>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium">Pogas teksts<input required maxLength={80} value={action.label} onChange={event => update(action.key, { label: event.target.value })} placeholder="Pieteikties" className={FIELD} /></label>
        <label className="text-sm font-medium">Saite<input required maxLength={1000} value={action.href} onChange={event => update(action.key, { href: event.target.value })} placeholder="https://… vai /klubs/…" className={FIELD} /></label>
        <label className="text-sm font-medium">Izskats<select value={action.style} onChange={event => update(action.key, { style: event.target.value === "outline" ? "outline" : "primary" })} className={FIELD}><option value="primary">Zelta poga</option><option value="outline">Kontūra</option></select></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={action.newTab} onChange={event => update(action.key, { newTab: event.target.checked })} />Atvērt jaunā cilnē</label>
      </div>
    </div>)}</div>
    <button type="button" disabled={actions.length >= 6} onClick={() => setActions(current => [...current, { key: crypto.randomUUID(), label: "", href: "", style: "primary", newTab: false }])} className="mt-4 flex min-h-control-md items-center gap-2 border border-line-strong px-4 text-sm disabled:opacity-40"><Plus className="size-4" />Pievienot pogu</button>
  </fieldset>;
}
