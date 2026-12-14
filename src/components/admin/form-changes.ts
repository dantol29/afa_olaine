import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import type { ChangeLine } from "@/components/admin/confirm-dialog";

// What a form changes: one reading of its fields and one comparison, behind the leave warning, "Nav izmaiņu" and the
// window's "Kas mainīsies", so the three cannot disagree. A field is read as it would be sent.
//
// A field says how it is shown with attributes: `data-change-label` (its name in the list; a hidden field without one
// counts as a change but is not listed), `data-change-text` (the value as the admin reads it), `data-change-kind`
// ("long": a text, never printed; "summary": only the `data-change-text` is said), `data-change-key` (several names that are one field), `data-change-negate` (a ticked box removes),
// and `data-row-label` on an ancestor groups the fields of one thing.

export type FieldKind = "text" | "long" | "summary" | "secret" | "check" | "multi" | "file";

export type FieldState = {
  label: string;
  group?: string;
  kind: FieldKind;
  listed: boolean;
  /** As sent; used to compare. */
  values: string[];
  /** As shown, one per value. */
  texts: string[];
  negate?: boolean;
};
export type FieldSnapshot = Map<string, FieldState>;

export type FieldChange = ChangeLine & { name: string; values: string[]; listed: boolean };

/** Longer single values are cut, so a window never turns into the text itself. */
const MAX_SHOWN_LENGTH = 80;
const EMPTY = "—";

const shorten = (text: string) => (text.length > MAX_SHOWN_LENGTH ? `${text.slice(0, MAX_SHOWN_LENGTH)}…` : text);
const filled = (values: string[]) => (values.every((value) => value === "") ? [] : values);

function shown(state: FieldState | undefined): string {
  if (!state) return EMPTY;
  if (state.kind === "check") return state.values.length > 0 ? "jā" : "nē";
  return state.texts.filter(Boolean).map(shorten).join("; ") || EMPTY;
}

function describe(before: FieldState | undefined, after: FieldState): { before: string; after: string } {
  const had = filled(before?.values ?? []).length > 0;
  const has = filled(after.values).length > 0;
  switch (after.kind) {
    case "long":
      return { before: "", after: !has ? "teksts izdzēsts" : had ? "teksts mainīts" : "teksts ievadīts" };
    case "summary":
      return { before: "", after: has ? after.texts[0] : "noņemtas" };
    case "secret":
      return { before: "", after: "mainīta" };
    case "file": {
      if (!has) return { before: "", after: "fails noņemts no izvēles" };
      return { before: "", after: after.texts.length === 1 ? `jauns fails: ${shorten(after.texts[0])}` : `jauni faili: ${after.texts.length}` };
    }
    case "multi": {
      const [plus, minus] = after.negate ? ["−", "+"] : ["+", "−"];
      const added = after.texts.filter((_, index) => !before?.values.includes(after.values[index]));
      const removed = (before?.texts ?? []).filter((_, index) => !after.values.includes(before!.values[index]));
      return { before: "", after: [...added.map((text) => `${plus} ${shorten(text)}`), ...removed.map((text) => `${minus} ${shorten(text)}`)].join("; ") };
    }
    default:
      return { before: shown(before), after: shown(after) };
  }
}

/** The fields that differ, in the form's order; a field that appeared or went away counts as filled from or to empty. */
export function diffSnapshots(before: FieldSnapshot, after: FieldSnapshot): FieldChange[] {
  const names = new Set([...after.keys(), ...before.keys()]);
  const changes: FieldChange[] = [];
  for (const name of names) {
    const old = before.get(name);
    const current = after.get(name) ?? { ...old!, values: [], texts: [] };
    const [from, to] = [filled(old?.values ?? []), filled(current.values)];
    const same = current.kind === "multi"
      ? JSON.stringify([...from].sort()) === JSON.stringify([...to].sort())
      : JSON.stringify(from) === JSON.stringify(to);
    if (same) continue;
    changes.push({ name, label: current.label, group: current.group, listed: current.listed, values: to, ...describe(old, current) });
  }
  return changes;
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

/** A choice's own words: what is inside the label's elements (a note beside the choice) is not said with it. */
function ownText(element: Element | null | undefined): string {
  if (!element) return "";
  const words = Array.from(element.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? "");
  return collapse(words.join(""));
}

/** What `labelWords` reads of a node; the browser's nodes have it, and so do a parsed document's in a test. */
export type LabelNode = { nodeType: number; nodeValue: string | null; tagName?: string; childNodes?: ArrayLike<LabelNode> };

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const FIELD_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);

const isField = (node: LabelNode) => FIELD_TAGS.has(node.tagName?.toUpperCase() ?? "");
const holdsField = (node: LabelNode): boolean => isField(node) || Array.from(node.childNodes ?? []).some(holdsField);

/**
 * A field's name from its label or legend: the words before the field, or after it where none stand before (a tick
 * box). Wrappers are read through, as the «?» sits in one together with the last word; what follows the field (a hint)
 * and what is inside it (options) is not the name.
 */
export function labelWords(label: LabelNode | null | undefined): string {
  let before = "";
  let after = "";
  let passed = false;
  const walk = (node: LabelNode) => {
    for (const child of Array.from(node.childNodes ?? [])) {
      if (child.nodeType === TEXT_NODE) {
        if (passed) after += child.nodeValue ?? "";
        else before += child.nodeValue ?? "";
      } else if (child.nodeType === ELEMENT_NODE) {
        // A box around the field («/klubs/» before an address) is the field itself, not part of the name.
        if (holdsField(child)) passed = true;
        else walk(child);
      }
    }
  };
  if (label) walk(label);
  return collapse(before) || collapse(after);
}

function kindOf(field: Field): FieldKind {
  if (field.dataset.changeKind === "summary") return "summary";
  if (field.dataset.changeKind === "long" || field.type === "textarea") return "long";
  if (field.type === "password") return "secret";
  if (field.type === "file") return "file";
  // A box with a value of its own is one of a list ("teamIds"); without one it is a yes or no.
  if (field.type === "checkbox") return field.hasAttribute("value") ? "multi" : "check";
  return "text";
}

function labelOf(field: Field, kind: FieldKind): string {
  const legend = field.type === "radio" || kind === "multi" ? labelWords(field.closest("fieldset")?.querySelector("legend")) : "";
  const label = field.dataset.changeLabel || field.getAttribute("aria-label") || legend || labelWords(field.labels?.[0]) || field.name;
  // "(nav obligāts)" helps while filling the form, not when naming what changed.
  return label.replace(/\s*\(nav obligāt[a-zā]*\)/, "");
}

/** The values a field sends and how each reads. Hidden code values that mean "nothing" are read as empty. */
function read(field: Field): { values: string[]; texts: string[] } {
  if (field instanceof HTMLInputElement) {
    if (field.type === "file") {
      const files = Array.from(field.files ?? []);
      return { values: files.map((file) => `${file.name}:${file.size}`), texts: files.map((file) => file.name) };
    }
    if (field.type === "checkbox" || field.type === "radio") {
      if (!field.checked) return { values: [], texts: [] };
      return { values: [field.value], texts: [field.dataset.changeText ?? ownText(field.labels?.[0])] };
    }
    const value = field.type === "hidden" && (field.value === "<p></p>" || field.value === "[]") ? "" : field.value;
    return { values: [value], texts: [value === "" ? "" : field.dataset.changeText ?? value] };
  }
  if (field instanceof HTMLSelectElement) {
    const options = Array.from(field.selectedOptions);
    return { values: options.map((option) => option.value), texts: options.map((option) => (option.value === "" ? "" : collapse(option.textContent ?? ""))) };
  }
  return { values: [field.value], texts: [field.value] };
}

export function snapshotForm(form: HTMLFormElement): FieldSnapshot {
  const snapshot: FieldSnapshot = new Map();
  for (const field of Array.from(form.elements)) {
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) continue;
    // A disabled field is not sent.
    if (!field.name || field.matches(":disabled") || ["submit", "button", "reset", "image"].includes(field.type)) continue;
    const name = field.dataset.changeKey ?? field.name;
    let state = snapshot.get(name);
    if (!state) {
      const kind = kindOf(field);
      state = {
        label: labelOf(field, kind),
        // A list of boxes is one field of the form, whichever rows its boxes sit in.
        group: kind === "multi" ? undefined : field.closest<HTMLElement>("[data-row-label]")?.dataset.rowLabel,
        kind,
        listed: field.type !== "hidden" || Boolean(field.dataset.changeLabel),
        values: [],
        texts: [],
        negate: field.dataset.changeNegate !== undefined,
      };
      snapshot.set(name, state);
    }
    const { values, texts } = read(field);
    state.values.push(...values);
    state.texts.push(...texts);
  }
  return snapshot;
}

/** For a field whose value is set by code (a time select, the text editor, a calendar in a popup): tells the form it
 *  changed, as typing would. Not on the first draw, which is the value the form opened with. */
export function useAnnounceInput(ref: RefObject<HTMLInputElement | null>, value: unknown) {
  const announced = useRef(value);
  useEffect(() => {
    if (announced.current === value) return;
    announced.current = value;
    ref.current?.dispatchEvent(new Event("input", { bubbles: true }));
  }, [ref, value]);
}

/**
 * The changes of the form given the ref, against how it opened or was last saved. `wholeDocument` is for a form whose
 * fields sit elsewhere on the page and belong to it by their `form` attribute: their events do not pass through it.
 */
export function useFormChanges({ wholeDocument = false }: { wholeDocument?: boolean } = {}) {
  const formRef = useRef<HTMLFormElement>(null);
  const baseline = useRef<FieldSnapshot | null>(null);
  const [changes, setChanges] = useState<FieldChange[]>([]);

  const readChanges = useCallback(
    () => (formRef.current && baseline.current ? diffSnapshots(baseline.current, snapshotForm(formRef.current)) : []),
    [],
  );
  const refresh = useCallback(() => {
    const next = readChanges();
    setChanges((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  }, [readChanges]);
  const rebase = useCallback(() => {
    if (formRef.current) baseline.current = snapshotForm(formRef.current);
    refresh();
  }, [refresh]);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    // Effects of the fields inside the form have already run here, so values they set are part of the start.
    baseline.current = snapshotForm(form);
    // After React has drawn what the event changed.
    const later = () => setTimeout(refresh, 0);
    const events = ["input", "change", "click", "reset"];
    const target: EventTarget = wholeDocument ? form.ownerDocument : form;
    for (const name of events) target.addEventListener(name, later);
    return () => { for (const name of events) target.removeEventListener(name, later); };
  }, [refresh, wholeDocument]);

  // A value set by the form's own state (a picked suggestion, a calendar day) redraws the form without any event.
  useEffect(() => {
    const timer = setTimeout(refresh, 0);
    return () => clearTimeout(timer);
  });

  return { formRef, changes, readChanges, rebase };
}
