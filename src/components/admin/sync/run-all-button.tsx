"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { startFullRun } from "@/app/admin/(protected)/ielade/actions";
import { PRIMARY_BUTTON } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { HelpTip } from "@/components/admin/help-tip";
import { runHref } from "@/lib/admin-sync/run-href";

// «Palaist ielādi tagad»: first a window with the connections that will be read, then the run starts and its own page
// opens, which follows it. A refusal (a run already going) stays in the window.

export function RunAllButton({ sources }: { sources: { id: number; label: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const start = () => startTransition(async () => {
    setError(null);
    try {
      const outcome = await startFullRun();
      if (!outcome.ok || outcome.runId === undefined) {
        setError(outcome.message);
        return;
      }
      setOpen(false);
      router.push(runHref(outcome.runId, outcome.sourceIds));
    } catch {
      // The answer did not arrive; the run may have started all the same.
      setError("Atbilde netika saņemta: ielāde, iespējams, tomēr sākta. Pirms mēģināt vēlreiz, skatiet Ielāde → Vēsture.");
      router.refresh();
    }
  });

  return (
    <>
      <span className="inline-flex items-center gap-1">
        <button type="button" className={PRIMARY_BUTTON} onClick={() => { setError(null); setOpen(true); }}>Palaist ielādi tagad</button>
        <HelpTip topic="ielade.runAll" label="Palaist ielādi tagad" />
      </span>
      <ConfirmDialog
        open={open}
        title="Palaist ielādi tagad"
        confirmLabel="Palaist"
        pendingLabel="Sāk..."
        pending={pending}
        error={error}
        blocked={sources.length === 0 ? "Nevienam avotam nav atzīmēts «Ielādēt automātiski» (pieteikuma cilne «Avoti»)." : null}
        onConfirm={start}
        onClose={() => setOpen(false)}
      >
        <p className="font-semibold">Tiks lasīti avoti: {sources.length}</p>
        <ul className="list-disc pl-5">{sources.map((source) => <li key={source.id}>{source.label}</li>)}</ul>
      </ConfirmDialog>
    </>
  );
}
