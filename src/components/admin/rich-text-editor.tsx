"use client";

import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import {
  Bold, Heading2, Heading3, Italic, Link2, List, ListOrdered,
  Pilcrow, Quote, Redo2, RemoveFormatting, Table2, Underline, Undo2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useAnnounceInput } from "@/components/admin/form-changes";
import { HelpTip } from "@/components/admin/help-tip";

const BUTTON = "flex size-control-md items-center justify-center rounded-md text-fg transition hover:bg-white hover:text-brand disabled:pointer-events-none disabled:opacity-35";

type RichTextEditorProps = {
  name: string;
  defaultValue: string;
  label: string;
  placeholder?: string;
  enableTables?: boolean;
  /** Shows a character counter; the server enforces the limit on the sanitised HTML. */
  maxLength?: number;
  /** Blocks form submission while the editor is empty (a hidden input cannot use the `required` attribute). */
  requiredMessage?: string;
};

export function RichTextEditor({ name, defaultValue, label, placeholder = "Sāc rakstīt…", enableTables = false, maxLength, requiredMessage }: RichTextEditorProps) {
  const [value, setValue] = useState(defaultValue);
  const [showRequired, setShowRequired] = useState(false);
  const [isDeletingTable, setIsDeletingTable] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useAnnounceInput(inputRef, value);
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
        // The sanitizer and public styles support none of these; disabled so the editor cannot show
        // formatting that is silently dropped on save. Underline already comes with StarterKit.
        code: false, codeBlock: false, strike: false, horizontalRule: false,
      }),
      Placeholder.configure({ placeholder }),
      ...(enableTables ? [TableKit.configure({ table: { resizable: false, renderWrapper: true } })] : []),
    ],
    content: defaultValue || "<p></p>",
    editorProps: {
      attributes: {
        class: "rich-text-editor min-h-72 px-4 py-3 text-base font-normal leading-7 text-fg-muted outline-none",
        "aria-label": label,
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      setValue(currentEditor.getHTML());
      setShowRequired(false);
    },
  });
  const tableState = useEditorState({ editor, selector: ({ editor: current }) => ({ inTable: current?.isActive("table") ?? false }) });

  // Runs before React's own submit handling, so preventDefault keeps the form action (and the user's other
  // fields and chosen files) untouched when the text is empty.
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form || !editor || !requiredMessage) return;
    const blockEmptySubmit = (event: SubmitEvent) => {
      if (!editor.isEmpty) return;
      event.preventDefault();
      setShowRequired(true);
      editor.commands.focus();
    };
    form.addEventListener("submit", blockEmptySubmit);
    return () => form.removeEventListener("submit", blockEmptySubmit);
  }, [editor, requiredMessage]);

  function insertLeagueTable() {
    if (!editor) return;
    const headings = ["Vieta", "Komanda", "Spēles", "U", "N", "Z", "GV", "IV", "+/−", "Punkti"];
    const cell = (type: string, text = "") => ({ type, content: [{ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) }] });
    editor.chain().focus().insertContent([
      { type: "table", content: [
        { type: "tableRow", content: headings.map(heading => cell("tableHeader", heading)) },
        ...Array.from({ length: 3 }, (_, index) => ({ type: "tableRow", content: headings.map((_, column) => cell("tableCell", column === 0 ? String(index + 1) : "")) })),
      ] },
      { type: "paragraph" },
    ]).run();
  }

  function setLink() {
    if (!editor) return;
    const current = editor.getAttributes("link").href as string | undefined;
    const href = window.prompt("Ievadi pilnu saiti, piemēram, https://example.com", current ?? "https://");
    if (href === null) return;
    if (!href.trim()) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href: href.trim() }).run();
  }

  const tool = (
    label: string,
    Icon: React.ComponentType<{ className?: string }>,
    action: () => void,
    active = false,
    disabled = !editor,
  ) => (
    <button key={label} type="button" title={label} aria-label={label} aria-pressed={active}
      disabled={disabled} onClick={action}
      className={`${BUTTON} ${active ? "bg-surface text-brand shadow-sm" : ""}`}>
      <Icon className="h-4 w-4" />
    </button>
  );

  return (
    <div className="mt-1.5 overflow-hidden rounded-lg border border-line-strong bg-surface focus-within:border-brand">
      <div className="flex flex-wrap items-center gap-1 border-b border-line-strong bg-surface-raised p-2">
        {tool("Rindkopa", Pilcrow, () => editor?.chain().focus().setParagraph().run(), editor?.isActive("paragraph"))}
        {tool("2. līmeņa virsraksts", Heading2, () => editor?.chain().focus().toggleHeading({ level: 2 }).run(), editor?.isActive("heading", { level: 2 }))}
        {tool("3. līmeņa virsraksts", Heading3, () => editor?.chain().focus().toggleHeading({ level: 3 }).run(), editor?.isActive("heading", { level: 3 }))}
        <span className="mx-1 h-5 w-px bg-surface-strong" />
        {tool("Treknraksts", Bold, () => editor?.chain().focus().toggleBold().run(), editor?.isActive("bold"))}
        {tool("Slīpraksts", Italic, () => editor?.chain().focus().toggleItalic().run(), editor?.isActive("italic"))}
        {tool("Pasvītrots", Underline, () => editor?.chain().focus().toggleUnderline().run(), editor?.isActive("underline"))}
        {tool("Saite", Link2, setLink, editor?.isActive("link"))}
        <span className="mx-1 h-5 w-px bg-surface-strong" />
        {tool("Aizzīmju saraksts", List, () => editor?.chain().focus().toggleBulletList().run(), editor?.isActive("bulletList"))}
        {tool("Numurēts saraksts", ListOrdered, () => editor?.chain().focus().toggleOrderedList().run(), editor?.isActive("orderedList"))}
        {tool("Citāts", Quote, () => editor?.chain().focus().toggleBlockquote().run(), editor?.isActive("blockquote"))}
        {tool("Notīrīt formatējumu", RemoveFormatting, () => editor?.chain().focus().unsetAllMarks().clearNodes().run())}
        <span className="mx-1 h-5 w-px bg-surface-strong" />
        {tool("Atsaukt", Undo2, () => editor?.chain().focus().undo().run(), false, !editor?.can().undo())}
        {tool("Atkārtot", Redo2, () => editor?.chain().focus().redo().run(), false, !editor?.can().redo())}
        {enableTables && <>
          <span className="mx-1 h-5 w-px bg-surface-strong" />
          <button type="button" disabled={!editor} onClick={() => editor?.chain().focus().insertTable({ rows: 4, cols: 3, withHeaderRow: true }).run()} className={`${BUTTON} w-auto gap-2 px-3`}><Table2 className="size-4" />Tabula</button>
          <span className="inline-flex items-center">
            <button type="button" disabled={!editor} onClick={insertLeagueTable} className={`${BUTTON} w-auto px-3`}>Līgas tabula</button>
            <HelpTip topic="editor.tables" label="Tabulas" />
          </span>
        </>}
      </div>
      {enableTables && tableState?.inTable && <div className="flex flex-wrap gap-2 border-b border-line-strong bg-surface-raised p-2" aria-label="Tabulas darbības">
        {([
          ["+ Rinda", () => editor?.chain().focus().addRowAfter().run()],
          ["− Rinda", () => editor?.chain().focus().deleteRow().run()],
          ["+ Kolonna", () => editor?.chain().focus().addColumnAfter().run()],
          ["− Kolonna", () => editor?.chain().focus().deleteColumn().run()],
          ["Virsraksta rinda", () => editor?.chain().focus().toggleHeaderRow().run()],
          ["Dzēst tabulu", () => setIsDeletingTable(true)],
        ] as const).map(([label, action]) => <button key={label} type="button" onClick={action} className="min-h-control-md border border-line-strong px-3 text-xs font-medium text-fg transition hover:bg-white hover:text-brand">{label}</button>)}
      </div>}
      <EditorContent editor={editor} />
      {enableTables && (
        <ConfirmDialog
          open={isDeletingTable}
          title="Dzēst šo tabulu?"
          confirmLabel="Dzēst tabulu"
          pending={false}
          danger
          onConfirm={() => {
            setIsDeletingTable(false);
            editor?.chain().focus().deleteTable().run();
          }}
          onClose={() => setIsDeletingTable(false)}
        >
          <p>Tabula ar visu saturu pazudīs no teksta.</p>
        </ConfirmDialog>
      )}
      {enableTables && <p className="border-t border-line-strong px-4 py-2 text-xs font-normal text-fg-subtle">“Līgas tabula” ievieto gatavas kolonnas. Visas vērtības ievadi manuāli. Ieklikšķini šūnā, lai pievienotu vai dzēstu rindas un kolonnas.</p>}
      {maxLength !== undefined && (
        <p className={`border-t border-line-strong px-4 py-2 text-xs font-normal ${value.length > maxLength ? "text-danger-bright" : "text-fg-subtle"}`}>
          {value.length.toLocaleString("lv-LV")} / {maxLength.toLocaleString("lv-LV")} rakstzīmes (ar formatējumu){value.length > maxLength ? ". Teksts ir pārāk garš." : ""} <HelpTip topic="editor.counter" label="Rakstzīmes" />
          <span className="ml-3 whitespace-nowrap">Saite <HelpTip topic="editor.link" label="Saite" /></span>
        </p>
      )}
      {showRequired && requiredMessage && <p role="alert" className="border-t border-line-strong px-4 py-2 text-sm font-medium text-danger-bright">{requiredMessage}</p>}
      <input ref={inputRef} type="hidden" name={name} value={value} data-change-label={label} data-change-kind="long" />
    </div>
  );
}
