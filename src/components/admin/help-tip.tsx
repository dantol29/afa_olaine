"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { CircleHelp } from "lucide-react";

import { HELP_TEXTS, type HelpKey } from "@/lib/admin-help-texts";
import { cn } from "@/lib/utils";

// The «?» beside a field's label or a heading, and the popup with its explanation.
//
// The trigger is a span with the button role, not a <button>, on purpose: a button is a labelable element, so inside
// <label>Name <HelpTip/> <input/></label> it would become the label's control, and a click on the name would open the
// help instead of going to the field. A span also cannot submit a form and stays usable in a disabled <fieldset>.

export function HelpTip({ topic, label, className }: {
  topic: HelpKey;
  /** The words the «?» stands beside, so a screen reader can tell one «?» from another. */
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  // A modal <dialog> makes everything outside it inert and covers it, so a popup opened in one has to be drawn in it.
  const [dialog, setDialog] = useState<HTMLDialogElement>();
  const trigger = useRef<HTMLSpanElement>(null);
  const name = label ? `Paskaidrojums: ${label}` : "Paskaidrojums";

  // Escape closes the popup only. Taken before the browser acts on it: otherwise it would also close the modal window.
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [open]);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) setDialog(trigger.current?.closest("dialog") ?? undefined);
        setOpen(nextOpen);
      }}
    >
      {/* The icon centres on the capitals of its label: `middle` follows lower-case letters and sits low beside
          uppercase headings. The icon is 1rem, hence the half rem. */}
      <Popover.Trigger
        nativeButton={false}
        render={<span ref={trigger} />}
        aria-label={name}
        // preventDefault keeps a surrounding label from clicking its field (or a <summary> from toggling).
        onClick={(event) => { event.preventDefault(); event.stopPropagation(); }}
        className={cn(
          "-my-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full align-middle supports-[height:1cap]:align-[calc(0.5cap-0.5rem)] text-slate-500 hover:text-club-red focus-visible:outline-2 focus-visible:outline-club-red data-popup-open:text-club-red",
          className,
        )}
      >
        <CircleHelp className="size-4" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal container={dialog}>
        {/* Outside the admin page the popup takes the admin's dark colours itself. "fixed" lets it leave a modal
            window's scrolling box instead of being cut off by it. */}
        <Popover.Positioner positionMethod="fixed" sideOffset={6} collisionPadding={8} className="admin-theme z-50">
          <Popover.Popup
            // The popup is still a child of the «?» for React, so a click in it must not reach a clickable parent.
            onClick={(event) => event.stopPropagation()}
            className="max-h-[var(--available-height)] w-[22rem] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-4 text-left text-sm font-normal tracking-normal whitespace-normal text-club-navy normal-case shadow-xl outline-none [overflow-wrap:anywhere]"
          >
            <Popover.Title className="sr-only">{name}</Popover.Title>
            <HelpText text={HELP_TEXTS[topic]} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A help text's markup as elements: paragraphs, "- " lists, **bold** and `monospace`. */
export function HelpText({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  let startsBlock = true;
  for (const line of text.split("\n")) {
    if (line === "") {
      startsBlock = true;
      continue;
    }
    const list = line.startsWith("- ");
    const last = blocks.at(-1);
    // A list may follow its introduction without a blank line, so a change of kind starts a block too.
    if (startsBlock || !list || !last?.list) blocks.push({ list, lines: [] });
    blocks.at(-1)!.lines.push(list ? line.slice(2) : line);
    startsBlock = false;
  }

  return (
    <div className="flex flex-col gap-2 leading-relaxed">
      {blocks.map((block, index) => block.list ? (
        <ul key={index} className="flex list-disc flex-col gap-1 pl-5">
          {block.lines.map((line, item) => <li key={item}>{inline(line)}</li>)}
        </ul>
      ) : (
        <p key={index}>{inline(block.lines[0])}</p>
      ))}
    </div>
  );
}

function inline(line: string): ReactNode[] {
  // Split with a capturing group: the marked pieces land on the odd places.
  return line.split(/(\*\*.+?\*\*|`[^`]+`)/).map((piece, index) => {
    if (index % 2 === 0) return piece;
    return piece.startsWith("`")
      ? <code key={index} className="font-mono text-[0.9em]">{piece.slice(1, -1)}</code>
      : <strong key={index} className="font-semibold">{piece.slice(2, -2)}</strong>;
  });
}
