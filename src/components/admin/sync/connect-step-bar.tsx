import { Check } from "lucide-react";

import { HelpTip } from "@/components/admin/help-tip";
import { CONNECT_STEPS, type ConnectState, type ConnectStep } from "@/lib/admin-sync/connect-steps";
import { cn } from "@/lib/utils";

// The five steps of connecting a source in one line: the current one in words, all of them as dots. It only shows: the
// step is where the data stands. Colours: the admin theme (globals.css) draws club-red as amber.

type Counts = ConnectState["counts"];
type StepState = "done" | "current" | "locked";

const NO_COUNTS: Counts = { 2: { answered: 0, total: 0 }, 3: { answered: 0, total: 0 }, 5: { answered: 0, total: 0 } };

const STATE_WORDS: Readonly<Record<StepState, string>> = { done: "gatavs", current: "tagad", locked: "vēl slēgts" };

const DOT: Readonly<Record<StepState, string>> = {
  done: "bg-emerald-300 text-emerald-950",
  current: "bg-club-red ring-4 ring-club-red/20",
  locked: "border border-current text-slate-500",
};

/** `finished`: step 5 is behind too. `games`: what step 4 still has to make. */
export function ConnectStepBar({ current, counts = NO_COUNTS, finished = false, games = null }: {
  current: ConnectStep; counts?: Counts; finished?: boolean; games?: number | null;
}) {
  const countOf = (step: ConnectStep): string | null => {
    if (step === 1) return null;
    if (step === 4) return games !== null && games > 0 && !finished ? `gaida: ${games}` : null;
    const { answered, total } = counts[step];
    return total > 0 ? `${answered} no ${total}` : null;
  };
  const currentCount = countOf(current);
  return (
    <div className="mb-5 flex items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2 whitespace-nowrap rounded-lg border border-slate-200 px-2.5 py-2 sm:px-3">
        <p className="min-w-0 truncate text-[13px] sm:text-sm">
          <span className={cn("font-heading font-semibold uppercase", finished ? "text-emerald-700" : "text-club-red")}>
            {finished ? "Pabeigts" : `${current}/${CONNECT_STEPS.length} · ${CONNECT_STEPS[current - 1].label}`}
          </span>
          {!finished && currentCount && <span className="text-slate-700"> · {currentCount}</span>}
        </p>
        <ol aria-label="Pieslēgšanas soļi" className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {CONNECT_STEPS.map(({ step, label }) => {
            const state: StepState = finished || step < current ? "done" : step === current ? "current" : "locked";
            const name = [`${step}. ${label} — ${STATE_WORDS[state]}`, countOf(step)].filter(Boolean).join(", ");
            return (
              <li key={step} aria-current={state === "current" ? "step" : undefined} className="flex">
                <span role="img" aria-label={name} title={name} className={cn("flex size-3.5 items-center justify-center rounded-full", DOT[state])}>
                  {state === "done" && <Check aria-hidden="true" className="size-2.5" strokeWidth={4} />}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      <HelpTip topic="connect.steps" label="Pieslēgšanas soļi" />
    </div>
  );
}
