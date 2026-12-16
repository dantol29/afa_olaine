"use client";

import { type ReactNode, useEffect, useRef } from "react";

import { AdminDialog, PRIMARY_BUTTON, QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { NO_ANSWER_TEXT } from "@/components/admin/confirmed-action";
import { Busy } from "@/components/admin/spinner";
import { confirmFocus } from "@/lib/admin-dialog-focus";

// "Are you sure?" in the admin's window: what changes, what the site shows, what cannot be undone; then the action's
// own name and "Atcelt". The window stays until the server has answered, and a refusal is shown inside it.

/** `before` is empty where only the result is worth saying (a list's additions, a long text). */
export type ChangeLine = { group?: string; label: string; before: string; after: string };

const DANGER_BUTTON = "rounded-lg bg-danger-solid px-4 py-2 text-sm font-semibold text-white transition hover:bg-danger-solid-hover disabled:opacity-50";
const SECTION_TITLE = "text-xs font-bold text-fg-subtle";

export function ConfirmDialog({
  open, title, confirmLabel, pendingLabel = "Saglabā…", pending, confirmDisabled = false, error, changes, siteEffects,
  irreversible, blocked, danger = false, discards = false, onConfirm, onClose, children, changesTitle = "Kas mainīsies",
}: {
  open: boolean;
  title: string;
  /** The verb of the action: "Saglabāt", "Dzēst", "Pārcelt". */
  confirmLabel: string;
  pendingLabel?: string;
  /** From the caller's useAdminForm or useTransition. */
  pending: boolean;
  /** The window still finds out whether the action is possible. */
  confirmDisabled?: boolean;
  /** The server's refusal. */
  error?: string | null;
  /** "Kas mainīsies". */
  changes?: ChangeLine[];
  /** The heading of the list of changes where it is not about a coming write. */
  changesTitle?: string;
  /** "Ko tas ietekmēs": the site and later loads. */
  siteEffects?: string[];
  irreversible?: string;
  /** Why the action is impossible; then the window offers no action, only «Aizvērt». */
  blocked?: string | null;
  danger?: boolean;
  /** The action throws something away without looking like a danger: Enter on opening must not do it. */
  discards?: boolean;
  /** Must not close the window itself: it closes when the sending ends without a refusal (useConfirmStep). */
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  // A second click before the button is drawn disabled would write twice, and the database does not refuse a second
  // protocol event or referee. The ref is read at click time, not at render time.
  const sent = useRef(false);
  const wasPending = useRef(pending);
  useEffect(() => { sent.current = false; }, [open]);
  useEffect(() => {
    if (wasPending.current && !pending) sent.current = false;
    wasPending.current = pending;
  }, [pending]);
  const confirm = () => {
    if (pending || sent.current) return;
    sent.current = true;
    onConfirm();
  };

  // Without an answer the write may have happened, so it is not offered again.
  const closeOnly = blocked ?? (error === NO_ANSWER_TEXT && !pending ? error : null);

  const focus = confirmFocus({ danger, irreversible, discards });

  // A window that opens still checking has its button grey, so the focus could not be put on it then.
  const confirmRef = useRef<HTMLButtonElement>(null);
  const wasDisabled = useRef(confirmDisabled);
  useEffect(() => {
    if (open && wasDisabled.current && !confirmDisabled && focus === "confirm") confirmRef.current?.focus();
    wasDisabled.current = confirmDisabled;
  }, [open, confirmDisabled, focus]);

  return (
    <AdminDialog open={open} title={title} onClose={onClose} dismissible={!pending}>
      {closeOnly ? (
        <p role="alert" className="font-semibold">{closeOnly}</p>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {children}
            {changes && changes.length > 0 && <Changes title={changesTitle} changes={changes} />}
            {siteEffects && siteEffects.length > 0 && (
              <div>
                <h3 className={SECTION_TITLE}>Ko tas ietekmēs</h3>
                {siteEffects.map((line) => <p key={line}>{line}</p>)}
              </div>
            )}
            {irreversible && <p className="font-semibold text-brand">{irreversible}</p>}
          </div>
          {error && !pending && <p role="alert" className="mt-3 font-semibold text-brand">{error}</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button type="button" onClick={onClose} disabled={pending} data-autofocus={focus === "cancel" || undefined} className={QUIET_BUTTON}>Atcelt</button>
            {/* A held Enter that opened the window must not run on into the action. */}
            <button
              ref={confirmRef} type="button" onClick={confirm} onKeyDown={(event) => { if (event.repeat) event.preventDefault(); }}
              disabled={pending || confirmDisabled} data-autofocus={focus === "confirm" || undefined} className={focus === "cancel" ? DANGER_BUTTON : PRIMARY_BUTTON}
            >
              {pending ? <Busy>{pendingLabel}</Busy> : confirmLabel}
            </button>
          </div>
        </>
      )}
    </AdminDialog>
  );
}

function Changes({ title, changes }: { title: string; changes: ChangeLine[] }) {
  const groups = [...new Set(changes.map((change) => change.group ?? ""))];
  return (
    <div>
      <h3 className={SECTION_TITLE}>{title}</h3>
      {groups.map((group) => (
        <div key={group}>
          {group && <p className="mt-1 font-semibold">{group}</p>}
          <ul>
            {changes.filter((change) => (change.group ?? "") === group).map((change, index) => (
              <li key={index} className="break-words">
                {change.label}: {change.before && `${change.before} → `}<span className="font-semibold">{change.after}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
