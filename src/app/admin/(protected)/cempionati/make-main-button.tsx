"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT } from "@/components/admin/confirmed-action";
import { announceSaved } from "@/components/admin/saved-notice";
import { MAIN_CHAMPIONSHIP_EFFECT } from "@/lib/admin-site-effects";

import { makeMainChampionship } from "./actions";

export function MakeMainButton({ championshipId, name, mainId, mainName }: {
  championshipId: number;
  name: string;
  /** The main one as the page shows it; null when there is none. */
  mainId: number | null;
  mainName: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const save = () => startTransition(async () => {
    setError(null);
    try {
      const result = await makeMainChampionship(championshipId, mainId);
      if (result?.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      announceSaved("Saglabāts.");
    } catch (thrown) {
      unstable_rethrow(thrown);
      setError(NO_ANSWER_TEXT);
    }
  });

  return (
    <>
      <button
        type="button"
        onClick={() => { setError(null); setOpen(true); }}
        className="admin-row-button shrink-0 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-fg transition hover:bg-surface-hover"
      >
        Padarīt par galveno
      </button>
      <ConfirmDialog
        open={open}
        title={`Sākumlapas galvenais čempionāts: ${mainName ?? "nav"} → ${name}`}
        confirmLabel="Padarīt par galveno"
        pending={pending}
        error={error}
        siteEffects={[MAIN_CHAMPIONSHIP_EFFECT]}
        onConfirm={save}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
