"use client";

import { Popover } from "@base-ui/react/popover";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mai", "Jūn", "Jūl", "Aug", "Sep", "Okt", "Nov", "Dec"];
const monthName = new Intl.DateTimeFormat("lv-LV", { month: "long", timeZone: "UTC" });

/** "2026-12" as "Decembris 2026". */
export function monthLabel(month: string): string {
  const name = monthName.format(new Date(`${month}-15T12:00:00Z`));
  return `${name[0].toUpperCase()}${name.slice(1)} ${month.slice(0, 4)}`;
}

const TRIGGER_CLASS = "flex min-h-12 w-full items-center justify-between gap-4 border px-4 py-3 font-heading text-[18px] font-semibold uppercase leading-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#fbb040] sm:w-auto sm:min-w-64 sm:px-7 sm:text-[22px]";
const ARROW_CLASS = "grid size-10 place-items-center border border-white/35 transition-colors enabled:hover:border-white disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#fbb040]";
const CELL_CLASS = "relative mx-auto flex size-14 items-center justify-center border-2 font-sans text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#fbb040]";

/** The time filter of /speles and /kalendars: a year with its twelve months, those in `months` ("YYYY-MM") marked with
 *  a dot like the calendar's days. `extra` is a choice above the months that is not a month. */
export function MonthPicker({ label, isFiltered, selected, months, currentYear, onSelect, extra }: {
  label: string;
  /** The shown time is not the page's default one: the button turns white, like a chosen team. */
  isFiltered: boolean;
  selected: string | null;
  months: readonly string[];
  currentYear: number;
  onSelect: (month: string) => void;
  extra?: { label: string; onSelect: () => void };
}) {
  const [open, setOpen] = useState(false);
  const selectedYear = selected ? Number(selected.slice(0, 4)) : currentYear;
  const [year, setYear] = useState(selectedYear);
  // The arrows go no further than the years with something in them, this year and the shown one.
  const years = [...months.map((month) => Number(month.slice(0, 4))), currentYear, selectedYear];

  function changeOpen(next: boolean) {
    if (next) setYear(selectedYear);
    setOpen(next);
  }

  function choose(action: () => void) {
    action();
    setOpen(false);
  }

  return (
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger className={`${TRIGGER_CLASS} ${isFiltered ? "border-white bg-white text-[#050505]" : "border-white/40 bg-[#050505] text-white hover:border-white"}`}>
        {label}
        <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start" className="z-50">
          <Popover.Popup aria-label="Mēneša izvēle" className="w-80 max-w-[calc(100vw-3rem)] border border-white/40 bg-[#121212] p-4 text-white shadow-xl">
            {extra && (
              <button type="button" aria-pressed={selected === null} onClick={() => choose(extra.onSelect)} className={`mb-3 min-h-12 w-full border-2 font-heading text-[18px] font-semibold uppercase focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#fbb040] ${selected === null ? "border-[#fbb040]" : "border-white/35 hover:border-white"}`}>
                {extra.label}
              </button>
            )}
            <div className="mb-3 flex items-center justify-between">
              <button type="button" aria-label="Iepriekšējais gads" disabled={year <= Math.min(...years)} onClick={() => setYear(year - 1)} className={ARROW_CLASS}><ChevronLeft className="size-4" aria-hidden="true" /></button>
              <span className="font-heading text-[24px] font-semibold">{year}</span>
              <button type="button" aria-label="Nākamais gads" disabled={year >= Math.max(...years)} onClick={() => setYear(year + 1)} className={ARROW_CLASS}><ChevronRight className="size-4" aria-hidden="true" /></button>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {SHORT_MONTHS.map((name, index) => {
                const month = `${year}-${String(index + 1).padStart(2, "0")}`;
                const isSelected = month === selected;
                const hasEntries = months.includes(month);
                return (
                  <button key={month} type="button" aria-label={`${monthLabel(month)}${hasEntries ? ", ir ieraksti" : ""}`} aria-pressed={isSelected} onClick={() => choose(() => onSelect(month))} className={`${CELL_CLASS} ${isSelected ? "border-[#fbb040]" : "border-transparent hover:bg-white/15"}`}>
                    {name}
                    {hasEntries && <span className="absolute bottom-1.5 size-1 rounded-full bg-[#fbb040]" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
