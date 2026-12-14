"use client";

import { Trash2, Undo2 } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { type FormEvent, type ReactNode, startTransition, useActionState, useEffect, useRef, useState } from "react";

import { QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { type ChangeLine, ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT, useConfirmStep } from "@/components/admin/confirmed-action";
import { CountLabel } from "@/components/admin/count-label";
import { NO_CHANGES_TEXT } from "@/components/admin/confirmed-form";
import { useFormChanges } from "@/components/admin/form-changes";
import { SaveButton } from "@/components/admin/save-button";
import { announceSaved } from "@/components/admin/saved-notice";
import { useLeaveGuard } from "@/components/admin/unsaved-changes";
import {
  type BatchResult, type BatchSummary, type Draft, draftField, keepChangedRows, MAX_BATCH_UPLOAD_BYTES, ORDER_FIELD, removeField,
  summarizeBatch, UPLOAD_LIMIT_TEXT, versionField,
} from "@/lib/admin-batch-fields";

// A table tab that collects edits and saves them with one button and one window: all of it or nothing. The rows' fields
// belong to the save bar's <form> by their `form` attribute, so add forms may sit between the tables (a form cannot be
// inside another). Nothing is written until "Saglabāt" in the window: adding, marking for deletion and moving only
// change the page. A refusal leaves everything typed where it is.

export const ADD_BUTTON_CLASS = "rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-club-navy transition hover:border-club-red disabled:opacity-50";
const ROW_BUTTON_CLASS = "admin-row-button inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition";
/** The background of a row that will be written. */
export const CHANGED_ROW_CLASS = "bg-amber-50";

/** The reason beside the actions that reload a tab (a move, a copy, an import) while it holds unsaved edits. */
export const BULK_BLOCKED_TEXT = "Vispirms saglabājiet vai atmetiet izmaiņas sastāvā";

/** The reason beside «Atcelt» while a section with a typed list is open: leaving editing would drop the list. */
export const CANCEL_BLOCKED_TEXT = "Vispirms aizveriet saraksta ievadi";

/** Tells the part of the tab outside the editor whether it holds unsaved edits. */
export function useReportChanges(hasChanges: boolean, report: (hasChanges: boolean) => void) {
  useEffect(() => {
    report(hasChanges);
    return () => report(false);
  }, [hasChanges, report]);
}

/** The editor is drawn anew when the saved rows change and after each save or discard, so no old default stays. */
export function useEditorKey(version: string) {
  const [generation, setGeneration] = useState(0);
  return { key: `${version}:${generation}`, reload: () => setGeneration((current) => current + 1) };
}

type Asked = { data: FormData; lines: ChangeLine[]; effects: string[]; labels: Record<string, string>; warnings: string[] };

export function useCollectedEditor({ formId, action, title, siteEffects, reload, order, uploadsLimited = false, warnings, cancellable = false, cancelBlocked = null }: {
  formId: string;
  action: (data: FormData) => Promise<BatchResult>;
  /** The window's question, e.g. «Saglabāt izmaiņas sastāvā?». */
  title: string;
  /** "Ko tas ietekmēs" in the window. */
  siteEffects: string[];
  reload: () => void;
  /** For tabs with arrows: the field holding a row's place, and the fingerprint to check when the order changed. */
  order?: { field: string; changed: boolean; version: string };
  uploadsLimited?: boolean;
  /** What the window warns of without refusing, from every field as it stands (before the unchanged rows are left out). */
  warnings?: (data: FormData) => string[];
  /** For an editor opened by «Labot»: its second button is «Atcelt», which also leaves editing (`reload` does that). */
  cancellable?: boolean;
  /** Why «Atcelt» may not be pressed now: leaving editing would drop what is typed outside the rows. */
  cancelBlocked?: string | null;
}) {
  const { formRef, changes, readChanges, rebase } = useFormChanges({ wholeDocument: true });
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [removed, setRemoved] = useState<ReadonlyMap<string, string>>(new Map());
  const [generations, setGenerations] = useState<Record<string, number>>({});
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [isDiscarding, setDiscarding] = useState(false);
  const draftNumber = useRef(0);
  const orderFields = order ? [order.field] : [];

  const summarize = (fields: typeof changes): BatchSummary => summarizeBatch(fields, drafts, removed, orderFields);
  const summary = summarize(changes);

  const [result, run, pending] = useActionState(async (_previous: BatchResult, data: FormData): Promise<BatchResult> => {
    let answer: BatchResult;
    try {
      answer = await action(data);
    } catch (error) {
      unstable_rethrow(error);
      return { error: NO_ANSWER_TEXT };
    }
    if (!answer?.error) {
      announceSaved(answer?.message);
      reload();
    }
    return answer;
  }, undefined);
  const step = useConfirmStep<Asked>(pending, result?.error);

  useLeaveGuard(() => {
    const unsaved = summarize(readChanges());
    return unsaved.count === 0 ? null : unsaved.lines;
  }, pending);

  const uploadRefusal = uploadsLimited && summary.uploadBytes > MAX_BATCH_UPLOAD_BYTES ? UPLOAD_LIMIT_TEXT : null;
  const disabledReason = summary.count === 0 ? NO_CHANGES_TEXT : uploadRefusal;

  // Nothing typed: there is nothing to ask about.
  const cancel = () => {
    if (summarize(readChanges()).count > 0) setDiscarding(true);
    else reload();
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fresh = summarize(readChanges());
    if (pending || fresh.count === 0) return;
    // Only changed rows are checked: a stored value the field would not accept must not block the others.
    for (const field of Array.from(form.elements) as HTMLInputElement[]) {
      const [prefix, key] = (field.name ?? "").split(":");
      if (prefix !== "u" || !fresh.touched.has(key) || field.checkValidity()) continue;
      field.closest("details")?.setAttribute("open", "");
      field.reportValidity();
      return;
    }
    if (uploadsLimited && fresh.uploadBytes > MAX_BATCH_UPLOAD_BYTES) return;
    const whole = new FormData(form);
    const warned = warnings?.(whole) ?? [];
    const data = keepChangedRows(whole, fresh, removed, orderFields);
    if (order?.changed) data.set(ORDER_FIELD, order.version);
    setDismissed(new Set());
    step.ask({ data, lines: fresh.lines, effects: siteEffects, labels: fresh.labels, warnings: warned });
  };

  const rowErrors: Record<string, string> = Object.fromEntries(
    Object.entries(result?.rowErrors ?? {}).filter(([key]) => !dismissed.has(key)),
  );
  const dismiss = (key: string) => setDismissed((current) => new Set(current).add(key));
  // A refusal about rows stops being shown once each of them was taken back.
  const isAnswered = Object.keys(result?.rowErrors ?? {}).length > 0 && Object.keys(rowErrors).length === 0;

  // The admin main area scrolls sideways for wide tables, which stops `sticky`; with something to save the bar is
  // fixed to the window instead, and the spacer keeps the last rows reachable above it.
  const hasChanges = summary.count > 0;
  const saveBar = (
    <>
    {hasChanges && <div aria-hidden className="h-36 sm:h-20" />}
    <form
      id={formId}
      ref={formRef}
      noValidate
      onSubmit={onSubmit}
      className={`z-10 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4${hasChanges ? " fixed inset-x-3 bottom-3 shadow-lg lg:left-[calc(16rem+0.75rem)]" : ""}`}
    >
      <SaveButton label={<CountLabel label="Saglabāt izmaiņas" count={summary.count} tone="inherit" />} pending={pending} disabledReason={disabledReason} />
      <button type="button" onClick={cancellable ? cancel : () => setDiscarding(true)} disabled={pending || (cancellable ? cancelBlocked !== null : summary.count === 0)} className={QUIET_BUTTON}>
        {cancellable ? "Atcelt" : "Atmest izmaiņas"}
      </button>
      {result?.error && !pending && !isAnswered && <p role="alert" className="w-full text-sm font-semibold text-club-red">{result.error}</p>}
    </form>
    </>
  );

  const refused = step.dialogState.error ? Object.entries(result?.rowErrors ?? {}) : [];
  const dialog = (
    <>
      <ConfirmDialog
        {...step.dialogState}
        title={title}
        confirmLabel="Saglabāt"
        discards={removed.size > 0}
        changes={step.asked?.lines}
        siteEffects={step.asked?.effects}
        onConfirm={() => { const asked = step.asked; if (asked) startTransition(() => run(asked.data)); }}
      >
        {step.asked?.warnings.map((warning) => <p key={warning} className="font-semibold text-club-red">{warning}</p>)}
        {refused.length > 0 && (
          <ul role="alert" className="font-semibold text-club-red">
            {refused.map(([key, message]) => <li key={key}>{step.asked?.labels[key] ?? key}: {message}</li>)}
          </ul>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={isDiscarding}
        title={`Atmest izmaiņas (${summary.count})?`}
        confirmLabel="Atmest"
        discards
        pending={false}
        onConfirm={() => { setDiscarding(false); reload(); }}
        onClose={() => setDiscarding(false)}
      >
        <p>Ievadītais un nesaglabātais pazudīs. Datubāzē nekas nemainās.</p>
      </ConfirmDialog>
    </>
  );

  return {
    formId,
    /** Takes the fields as they now stand for the start: for a tab redrawn without being mounted anew. */
    rebase,
    pending,
    cancel,
    hasChanges: summary.count > 0,
    saveBar,
    dialog,
    rowErrors,
    drafts,
    addDraft: (draft: Omit<Draft, "key">) => {
      draftNumber.current += 1;
      const key = `new-${draftNumber.current}`;
      setDrafts((current) => [...current, { ...draft, key }]);
      return key;
    },
    dropDraft: (key: string) => {
      setDrafts((current) => current.filter((draft) => draft.key !== key));
      dismiss(key);
    },
    isRemoved: (key: string) => removed.has(key),
    isChanged: (key: string) => summary.edited.has(key) || removed.has(key),
    markRemoved: (key: string, label: string) => setRemoved((current) => new Map(current).set(key, label)),
    /** Puts a row back as it was saved. */
    undoRow: (key: string) => {
      setRemoved((current) => new Map([...current].filter(([removedKey]) => removedKey !== key)));
      setGenerations((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
      dismiss(key);
    },
    /** Key of a row's fields: changed by "Atsaukt", which draws them anew with their saved values. */
    fieldsKey: (key: string) => `${key}:${generations[key] ?? 0}`,
  };
}

export type CollectedEditor = ReturnType<typeof useCollectedEditor>;

/** The hidden fields of an existing row: the version it was shown with and, when marked, the deletion. */
export function RowMarks({ editor, rowKey, version }: { editor: CollectedEditor; rowKey: string; version: string }) {
  return (
    <>
      <input type="hidden" form={editor.formId} name={versionField(rowKey)} value={version} />
      {editor.isRemoved(rowKey) && <input type="hidden" form={editor.formId} name={removeField(rowKey)} value="1" />}
    </>
  );
}

/** What a new row will send. */
export function DraftFields({ editor, draft }: { editor: CollectedEditor; draft: Draft }) {
  return (
    <>
      {Object.entries(draft.values).map(([field, value]) => (
        <input key={field} type="hidden" form={editor.formId} name={draftField(draft.kind, draft.key, field)} value={value} />
      ))}
    </>
  );
}

export function RowError({ editor, rowKey }: { editor: CollectedEditor; rowKey: string }) {
  const error = editor.rowErrors[rowKey];
  return error ? <p role="alert" className="mt-1 text-xs font-semibold text-club-red">{error}</p> : null;
}

/** The square buttons of a low roster row, as high as its fields. */
const ICON_BUTTON_CLASS = "inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 transition disabled:cursor-not-allowed disabled:opacity-40";

/** RowActions of a low roster row: the same two actions as icons, each named with its row. What it did to the row is
 *  said by RemovedNote, under the row's name. */
export function RowIconActions({ editor, rowKey, label }: { editor: CollectedEditor; rowKey: string; label: string }) {
  return (
    <div className="flex items-center justify-end gap-1">
      {(editor.isChanged(rowKey) || editor.rowErrors[rowKey]) && (
        <button type="button" onClick={() => editor.undoRow(rowKey)} aria-label={`Atsaukt: ${label}`} title="Atsaukt" className={`${ICON_BUTTON_CLASS} text-club-navy hover:border-club-red`}>
          <Undo2 className="size-4" aria-hidden="true" />
        </button>
      )}
      {!editor.isRemoved(rowKey) && (
        <button type="button" onClick={() => editor.markRemoved(rowKey, label)} disabled={editor.pending} aria-label={`Dzēst: ${label}`} title="Dzēst" className={`${ICON_BUTTON_CLASS} admin-delete hover:bg-red-500/10`}>
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function RemovedNote({ editor, rowKey }: { editor: CollectedEditor; rowKey: string }) {
  return editor.isRemoved(rowKey) ? <span className="block text-xs font-semibold text-club-red">Tiks dzēsts, saglabājot</span> : null;
}

/** "Dzēst" marks the row; "Atsaukt" takes back the mark or the row's edits. `blocked`: why it cannot be deleted. */
export function RowActions({ editor, rowKey, label, blocked, beforeDelete, children }: {
  editor: CollectedEditor;
  rowKey: string;
  label: string;
  blocked?: string | null;
  /** Right before «Dzēst», after «Atsaukt»: a row's arrows, which must not move when «Atsaukt» appears. */
  beforeDelete?: ReactNode;
  children?: ReactNode;
}) {
  const isRemoved = editor.isRemoved(rowKey);
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center justify-end gap-1">
        {children}
        {(editor.isChanged(rowKey) || editor.rowErrors[rowKey]) && (
          <button type="button" onClick={() => editor.undoRow(rowKey)} className={`${ROW_BUTTON_CLASS} text-club-navy underline`}>Atsaukt</button>
        )}
        {beforeDelete}
        {!isRemoved && (
          <button
            type="button"
            onClick={() => editor.markRemoved(rowKey, label)}
            disabled={Boolean(blocked) || editor.pending}
            className={`${ROW_BUTTON_CLASS} admin-delete hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40`}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Dzēst
          </button>
        )}
      </div>
      {isRemoved && <span className="admin-delete text-xs font-semibold">Tiks dzēsts, saglabājot</span>}
      {blocked && <span className="text-xs text-slate-500">{blocked}</span>}
    </div>
  );
}

/** "Atsaukt" of a row that is not saved yet. */
export function DropDraft({ editor, draft }: { editor: CollectedEditor; draft: Draft }) {
  return (
    <button type="button" onClick={() => editor.dropDraft(draft.key)} className={`${ROW_BUTTON_CLASS} text-club-navy underline`}>Atsaukt</button>
  );
}
