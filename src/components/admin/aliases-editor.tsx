"use client";

import { useActionState, useState } from "react";

import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";

// Variants of a record (a person, a player, an entry, an opponent, a venue): how sources write the name, or the number
// in a source (LFF, Viola). A wrong variant is deleted here, so a mistaken match is not repeated. The card passes its own actions.

type Alias = { id: number; kind: "name" | "external_id"; sourceType: string | null; value: string };
type FormState = { error?: string } | undefined;

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const SOURCE_LABELS: Record<string, string> = { lff: "LFF", viola: "Viola" };

export function AliasesEditor({
  aliases,
  addAction,
  deleteAction,
}: {
  aliases: Alias[];
  /** Adds a variant to this card's owner (already bound to the owner). */
  addAction: (prevState: FormState, formData: FormData) => Promise<FormState>;
  deleteAction: (aliasId: number) => Promise<FormState>;
}) {
  const [state, formAction, pending] = useActionState(addAction, undefined);
  const [kind, setKind] = useState<Alias["kind"]>("name");

  return (
    <div className="max-w-2xl">
      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-4 font-semibold">Variants</th>
            <th className="p-4 font-semibold">Veids</th>
            <th className="p-4" />
          </tr>
        </thead>
        <tbody>
          {aliases.map((alias) => (
            <tr key={alias.id} className="border-b border-slate-100 last:border-0">
              <td className="p-4 font-semibold text-club-navy">{alias.value}</td>
              <td className="p-4 text-slate-500">
                {alias.kind === "name" ? "vārds" : `numurs (${SOURCE_LABELS[alias.sourceType ?? ""] ?? alias.sourceType})`}
              </td>
              <td className="p-4">
                <RefusableDeleteButton action={deleteAction.bind(null, alias.id)} confirmMessage={`Dzēst variantu "${alias.value}"?`} />
              </td>
            </tr>
          ))}
          {aliases.length === 0 && (
            <tr>
              <td colSpan={3} className="p-8 text-center text-slate-400">Variantu vēl nav.</td>
            </tr>
          )}
        </tbody>
      </table>

      <form action={formAction} className="mt-6 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm">
        <label className="block w-40 text-sm font-semibold text-club-navy">
          Veids
          <select name="kind" value={kind} onChange={(event) => setKind(event.target.value as Alias["kind"])} className={FIELD_CLASS}>
            <option value="name">vārds</option>
            <option value="external_id">avota numurs</option>
          </select>
        </label>
        {kind === "external_id" && (
          <label className="block w-32 text-sm font-semibold text-club-navy">
            Avots
            <select name="sourceType" required defaultValue="lff" className={FIELD_CLASS}>
              <option value="lff">LFF</option>
              <option value="viola">Viola</option>
            </select>
          </label>
        )}
        <label className="block min-w-48 flex-1 text-sm font-semibold text-club-navy">
          Vērtība
          <input type="text" name="value" required className={FIELD_CLASS} />
        </label>
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
        >
          + Pievienot
        </button>
      </form>
      {state?.error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p>}
    </div>
  );
}
