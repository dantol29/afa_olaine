"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { ActionOutcome } from "@/lib/admin-sync/outcome";

// A button that starts a run (all connections, or one) and says at once what came of it; the run itself goes on in the
// background and its result shows in Vēsture. Also any other one-click sync action with an outcome («Atgriezt»).

export function RunButton({ label, action, quiet = false, pendingLabel = "Sāk..." }: {
  label: string; action: () => Promise<ActionOutcome>; quiet?: boolean; pendingLabel?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);
  const className = quiet
    ? "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy disabled:opacity-50"
    : "rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <button
        type="button" disabled={pending} className={className}
        onClick={() => startTransition(async () => {
          setOutcome(null);
          try {
            setOutcome(await action());
          } catch {
            setOutcome({ ok: false, message: "Neizdevās: mēģiniet vēlreiz." });
          }
          router.refresh();
        })}
      >
        {pending ? pendingLabel : label}
      </button>
      {outcome && <span role={outcome.ok ? "status" : "alert"} className={outcome.ok ? "text-sm font-semibold text-club-navy" : "text-sm font-semibold text-club-red"}>{outcome.message}</span>}
    </span>
  );
}
