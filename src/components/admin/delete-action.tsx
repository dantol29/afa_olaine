"use client";

import { Trash2 } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { type ReactNode, useRef, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT } from "@/components/admin/confirmed-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { announceSaved } from "@/components/admin/saved-notice";
import { Busy } from "@/components/admin/spinner";
import { cn } from "@/lib/utils";

// Every delete of the admin. It is known before "yes" whether the record can be deleted: a card computes the reason
// with the page (`blocked`), a list asks the server when the button is pressed (`check`). The server checks the same
// rule again inside the write, and its answer is shown in the window, never dropped.

const IRREVERSIBLE_TEXT = "Atgriezt nevarēs. Vecās vērtības paliek Žurnālā.";
const CHECK_FAILED_TEXT = "Neizdevās pārbaudīt, vai var dzēst. Aizveriet un mēģiniet vēlreiz.";

export function DeleteAction({ action, title, what, siteEffects, irreversible = IRREVERSIBLE_TEXT, blocked, check, compact = false }: {
  action: () => Promise<{ error?: string } | undefined>;
  title: string;
  /** What goes with the record. */
  what?: ReactNode;
  siteEffects?: string[];
  irreversible?: string;
  /** Why it cannot be deleted, computed with the page: the button is grey with the reason beside it. */
  blocked?: string | null;
  /** The same question asked when the button is pressed (lists); reads only. */
  check?: () => Promise<string | null>;
  /** In a table row. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // undefined while the check runs; null when nothing stands in the way.
  const [found, setFound] = useState<string | null | undefined>(null);
  // Only the answer of the latest check counts: the window may be closed and opened again meanwhile.
  const latestCheck = useRef(0);

  const ask = () => {
    setError(null);
    setOpen(true);
    const asked = ++latestCheck.current;
    setFound(check ? undefined : null);
    check?.().then(
      (reason) => { if (latestCheck.current === asked) setFound(reason); },
      () => { if (latestCheck.current === asked) setError(CHECK_FAILED_TEXT); },
    );
  };

  const remove = () => startTransition(async () => {
    setError(null);
    try {
      const result = await action();
      if (result?.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      announceSaved("Dzēsts.");
    } catch (thrown) {
      unstable_rethrow(thrown); // A delete from the record's own card redirects.
      setError(NO_ANSWER_TEXT);
    }
  });

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={ask}
        disabled={Boolean(blocked)}
        className={cn(
          "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 font-semibold text-club-red transition hover:bg-club-red/10 disabled:cursor-not-allowed disabled:opacity-40",
          compact ? "text-xs" : "text-sm",
        )}
      >
        <Trash2 className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden="true" />
        Dzēst
      </button>
      <DisabledReason text={blocked} />
      <ConfirmDialog
        open={open}
        title={found ? "Nevar dzēst" : title}
        confirmLabel="Dzēst"
        pendingLabel="Dzēš…"
        pending={pending}
        confirmDisabled={found === undefined}
        blocked={found ?? null}
        error={error}
        siteEffects={siteEffects}
        irreversible={irreversible}
        danger
        onConfirm={remove}
        onClose={() => setOpen(false)}
      >
        {found === undefined && !error && <p role="status" className="text-slate-500"><Busy>Pārbauda…</Busy></p>}
        {what && <div>{what}</div>}
      </ConfirmDialog>
    </div>
  );
}
