"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT, useConfirmStep } from "@/components/admin/confirmed-action";
import { announceSaved } from "@/components/admin/saved-notice";
import { Busy } from "@/components/admin/spinner";
import type { ActionOutcome } from "@/lib/admin-sync/outcome";

// A sync action of one button («Atgriezt» of a deleted game): asked in the admin's window, which says what came of it.

export function RunButton({ label, action, confirm, quiet = false, pendingLabel = "Dara..." }: {
  label: string; action: () => Promise<ActionOutcome>; confirm: { title: string; text: string }; quiet?: boolean; pendingLabel?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const step = useConfirmStep<true>(pending, error);
  const className = quiet
    ? "whitespace-nowrap rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm font-semibold text-fg transition hover:border-brand disabled:opacity-50"
    : "rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold transition hover:bg-brand-strong disabled:opacity-50";
  const run = () => startTransition(async () => {
    setError(null);
    try {
      const result = await action();
      if (result.ok) announceSaved(result.message);
      else setError(result.message);
    } catch (thrown) {
      unstable_rethrow(thrown);
      setError(NO_ANSWER_TEXT);
    }
    router.refresh();
  });
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <button type="button" disabled={pending} className={className} onClick={() => { setError(null); step.ask(true); }}>
        {pending ? <Busy>{pendingLabel}</Busy> : label}
      </button>
      <ConfirmDialog {...step.dialogState} title={confirm.title} confirmLabel={label} pendingLabel={pendingLabel} onConfirm={run}>
        <p>{confirm.text}</p>
      </ConfirmDialog>
    </span>
  );
}
