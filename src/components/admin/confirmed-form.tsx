"use client";

import { type FormEvent, type ReactNode, useEffect, useRef } from "react";

import { type FormResult, useAdminForm } from "@/components/admin/admin-form";
import { type ChangeLine, ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useConfirmStep } from "@/components/admin/confirmed-action";
import { diffSnapshots, type FieldChange, snapshotForm, useFormChanges } from "@/components/admin/form-changes";
import { useLeaveGuard } from "@/components/admin/unsaved-changes";
import { FILE_CLEARED_EVENT } from "@/lib/upload-image";

// A record form that asks before it writes: "Saglabāt" opens the window with what changes and what the site shows,
// and a form with nothing changed cannot be sent.

/** Whether making a new record asks too. */
export const CONFIRM_ON_CREATE = true;
export const NO_CHANGES_TEXT = "Nav izmaiņu";

type Options<Result> = {
  /** "create" sends a new record: the button is always active and the window lists every filled field. */
  mode: "create" | "edit";
  /** The question, e.g. «Saglabāt komandu „U15”?»; a new record may name itself from the typed fields. */
  title: string | ((data: FormData) => string);
  confirmLabel?: string;
  /** "Ko tas ietekmēs" in the window. */
  effects?: (changes: FieldChange[]) => string[];
  /** Replaces the list of changed fields where fields read better as one. */
  lines?: (changes: FieldChange[]) => ChangeLine[];
  /** Special warnings of the form, above the list. */
  extra?: (changes: FieldChange[]) => ReactNode;
  /** After a refusal that may be overridden: the button's new name and what to send with the form. */
  retry?: (state: Result | undefined) => { confirmLabel: string; field: [name: string, value: string] } | null;
  /** A refusal that sending again cannot change (the record has moved on): the window's button goes grey with it. */
  isFinal?: (state: Result | undefined) => boolean;
  /** Asks even where creating would not: what only the window offers needs the window. */
  alwaysAsk?: boolean;
  /** For forms that add something: empty the fields after a success. */
  clear?: boolean;
  onSaved?: () => void;
};

type Asked = {
  form: HTMLFormElement;
  submitter: HTMLElement | null;
  title: string;
  changes: ChangeLine[];
  effects: string[];
  extra: ReactNode;
};

export function useConfirmedForm<Result extends FormResult>(
  action: (prevState: Result | undefined, formData: FormData) => Promise<Result | undefined>,
  options: Options<Result>,
) {
  const { state, send, pending } = useAdminForm(action, { clear: options.clear, onSaved: options.onSaved });
  const { formRef, changes, readChanges, rebase } = useFormChanges();
  useLeaveGuard(() => {
    const edits = readChanges();
    return edits.length === 0 ? null : edits.filter((change) => change.listed);
  }, pending);
  const step = useConfirmStep<Asked>(pending, state?.error);
  const creating = options.mode === "create";

  // A save that keeps the page open: what is shown now is the saved record. A chosen file is let go, or the next save
  // would upload it again without listing it.
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending && !state?.error) {
      for (const input of formRef.current?.querySelectorAll<HTMLInputElement>('input[type="file"]') ?? []) {
        input.value = "";
        // A field that shows its chosen file (ImageUploadField) follows the input; other fields need not hear of it.
        input.dispatchEvent(new Event(FILE_CLEARED_EVENT));
      }
      rebase();
    }
    wasPending.current = pending;
  }, [pending, state, formRef, rebase]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    // The text editor stops an empty required text before this.
    if (event.defaultPrevented) return;
    event.preventDefault();
    const form = event.currentTarget;
    const { submitter } = event.nativeEvent as SubmitEvent;
    const edits = readChanges();
    // Enter must not send an unchanged record either.
    if (!creating && edits.length === 0) return;
    if (creating && !CONFIRM_ON_CREATE && !options.alwaysAsk) return send(form, submitter);
    const written = creating ? diffSnapshots(new Map(), snapshotForm(form)) : edits;
    step.ask({
      form,
      submitter,
      title: typeof options.title === "string" ? options.title : options.title(new FormData(form)),
      changes: options.lines?.(written) ?? written.filter((change) => change.listed),
      effects: options.effects?.(written) ?? [],
      extra: options.extra?.(written),
    });
  };

  const { asked } = step;
  const retry = step.dialogState.error ? options.retry?.(state) ?? null : null;
  const dialog = (
    <ConfirmDialog
      {...step.dialogState}
      confirmDisabled={Boolean(step.dialogState.error) && options.isFinal?.(state)}
      title={asked?.title ?? ""}
      confirmLabel={retry?.confirmLabel ?? options.confirmLabel ?? (creating ? "Izveidot" : "Saglabāt")}
      changes={asked?.changes}
      siteEffects={asked?.effects}
      onConfirm={() => { if (asked) send(asked.form, asked.submitter, retry?.field); }}
    >
      {asked?.extra}
    </ConfirmDialog>
  );

  return {
    formRef,
    onSubmit,
    saveButton: { pending, disabledReason: !creating && changes.length === 0 ? NO_CHANGES_TEXT : null },
    state,
    pending,
    dialog,
  };
}
