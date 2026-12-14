import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// Every number beside a label in the admin (menu, tabs, switches, links, headings) is drawn here, so its look changes
// in this file only; nobody writes "(n)" by hand.

type Tone =
  /** Small grey number: how much there is. */
  | "quiet"
  /** Amber pill with dark text: something waits for the admin. A zero stays quiet. */
  | "attention"
  /** Takes the colour of the surroundings, for a number inside a coloured button. */
  | "inherit";

// The number is an inline-block with a margin instead of a space: the underline of a surrounding link then ends with
// the word. 0.5em keeps it small beside a page heading; 0.75rem keeps it readable beside small text. A plain number
// stands on the label's baseline; only the pill is centred on it.
const BASE_CLASS = "ml-1.5 inline-block font-sans text-[length:max(0.75rem,0.5em)] normal-case leading-5 tracking-normal tabular-nums";
const TONE_CLASS: Record<Tone, string> = {
  quiet: "align-baseline font-normal text-[#8f8f8f]",
  // Fixed colours: the admin theme turns `club-navy` into near white, which would vanish on amber.
  attention: "align-middle min-w-5 rounded-full bg-[#fbb040] px-1.5 text-center font-bold text-[#050505]",
  inherit: "align-baseline font-normal",
};

/** "12", "300+" for a list cut at its limit, "3 no 25" for a filtered one. */
export function countText(count: number, { total, isCapped }: { total?: number; isCapped?: boolean } = {}): string {
  const shown = `${count}${isCapped ? "+" : ""}`;
  return total === undefined || total === count ? shown : `${shown} no ${total}`;
}

export function CountLabel({ label, count, total, isCapped, tone = "quiet", hideZero, className }: {
  label?: ReactNode;
  /** Left out: the label alone. */
  count?: number;
  total?: number;
  isCapped?: boolean;
  tone?: Tone;
  hideZero?: boolean;
  className?: string;
}) {
  if (count === undefined || (hideZero && count === 0)) return <>{label}</>;
  const text = countText(count, { total, isCapped });
  return (
    <>
      {label}
      <span aria-hidden="true" data-count={text} className={cn(BASE_CLASS, TONE_CLASS[tone === "attention" && count === 0 ? "quiet" : tone], className)}>
        {text}
      </span>
      {/* Read aloud (and copied) as "label (n)", not as one word with the number. */}
      <span className="sr-only"> ({text})</span>
    </>
  );
}
