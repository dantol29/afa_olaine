"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";

import { startFullRun } from "@/app/admin/(protected)/ielade/actions";
import { PRIMARY_BUTTON } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { HelpTip } from "@/components/admin/help-tip";
import { Busy } from "@/components/admin/spinner";
import type { ActionOutcome } from "@/lib/admin-sync/outcome";
import { runHref } from "@/lib/admin-sync/run-href";
import type { HelpKey } from "@/lib/admin-help-texts";

// A button that starts a load («Palaist ielādi tagad», «Ielādēt spēles»): first a window with the connections that will
// be read, then the run starts and its own page opens, which follows it. A refusal (a run already going) stays in the
// window.

type Source = { id: number; label: string };

export function RunAllButton({ sources }: { sources: Source[] }) {
  return (
    <StartRunButton
      label="Palaist ielādi tagad" action={startFullRun} sources={sources} help="ielade.runAll"
      blocked={sources.length === 0 ? "Nevienam avotam nav atzīmēts «Ielādēt automātiski» (pieteikuma cilne «Avoti»)." : null}
    />
  );
}

export function StartRunButton({ label, action, sources, help, blocked = null, stayAt, children }: {
  label: string;
  action: () => Promise<ActionOutcome>;
  sources: Source[];
  help?: HelpKey;
  /** Why it cannot be started; said in the window. */
  blocked?: string | null;
  /** The page that follows the load itself (`?run=`) instead of the run's page. */
  stayAt?: string;
  /** What the window says above the list of connections. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const start = () => startTransition(async () => {
    setError(null);
    try {
      const outcome = await action();
      if (!outcome.ok || outcome.runId === undefined) {
        setError(outcome.message);
        return;
      }
      setOpen(false);
      router.push(stayAt ? `${stayAt}?run=${outcome.runId}` : runHref(outcome.runId, outcome.sourceIds));
    } catch {
      // The answer did not arrive; the run may have started all the same.
      setError("Atbilde netika saņemta: ielāde, iespējams, tomēr sākta. Pirms mēģināt vēlreiz, skatiet Ielāde → Vēsture.");
      router.refresh();
    }
  });

  return (
    <>
      <span className="inline-flex items-center gap-1">
        <button type="button" className={PRIMARY_BUTTON} onClick={() => { setError(null); setOpen(true); }}>{pending ? <Busy>Sāk...</Busy> : label}</button>
        {help && <HelpTip topic={help} label={label} />}
      </span>
      <ConfirmDialog
        open={open}
        title={label}
        confirmLabel="Palaist"
        pendingLabel="Sāk..."
        pending={pending}
        error={error}
        blocked={blocked}
        onConfirm={start}
        onClose={() => setOpen(false)}
      >
        {children}
        <p className="font-semibold">Tiks lasīti avoti: {sources.length}</p>
        <ul className="list-disc pl-5">{sources.map((source) => <li key={source.id}>{source.label}</li>)}</ul>
      </ConfirmDialog>
    </>
  );
}
