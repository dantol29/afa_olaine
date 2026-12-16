import type { ReactNode } from "react";

import { DisabledReason } from "@/components/admin/disabled-reason";
import { Busy } from "@/components/admin/spinner";
import { cn } from "@/lib/utils";

const BUTTON = "rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold transition hover:bg-brand-strong disabled:opacity-50";

/** The submit button of an admin form. Grey while sending or with nothing to save, and then it says why beside it. */
export function SaveButton({ label, pending, disabledReason, className, buttonClassName }: {
  label: ReactNode;
  pending: boolean;
  disabledReason?: string | null;
  /** Of the line holding the button and its reason. */
  className?: string;
  buttonClassName?: string;
}) {
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-3", className)}>
      <button type="submit" disabled={pending || Boolean(disabledReason)} className={cn(BUTTON, buttonClassName)}>
        {pending ? <Busy>Saglabā…</Busy> : label}
      </button>
      <DisabledReason text={!pending && disabledReason} />
    </span>
  );
}
