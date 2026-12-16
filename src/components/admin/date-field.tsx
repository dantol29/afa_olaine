"use client";

import { useRef, useState, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

import { useAnnounceInput } from "@/components/admin/form-changes";
import { CalendarMonthGrid, MONTHS } from "@/components/calendar-month-grid";
import { CALENDAR_NAV_CLASS, CALENDAR_POPUP_CLASS, CALENDAR_POSITIONER_CLASS, CALENDAR_SELECT_CLASS } from "@/lib/calendar-popup-style";
import { formatFullDate } from "@/lib/date-display";
import { cn } from "@/lib/utils";

// An admin date picked only from a calendar, shown as "05.12.2026". The browser's own date field shows the order of
// its language (12/05/2026 in English), and typing into it invites mistakes, so it is not used. The value goes to the
// form as a date key ("YYYY-MM-DD") under `name`, like the browser's field did, so the server actions are unchanged.

/** Years offered around today and the current value; admin dates are near the present. */
const YEARS_BACK = 2;
const YEARS_AHEAD = 3;

function todayKey(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Riga", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function DateField({ name, label, help, hint, value, onChange, min, required, className }: {
  /** Omit for a field that only drives the page (it then sends nothing with the form). */
  name?: string;
  label: string;
  /** The «?» beside the label. */
  help?: ReactNode;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  required?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  // The calendar opens outside the form's elements, so the form learns of a picked day only from here.
  const input = useRef<HTMLInputElement>(null);
  useAnnounceInput(input, value);
  const [shown, setShown] = useState({ year: 0, month: 0 });

  function openAt(dateKey: string) {
    setShown({ year: Number(dateKey.slice(0, 4)), month: Number(dateKey.slice(5, 7)) - 1 });
  }

  function moveMonth(delta: number) {
    const date = new Date(Date.UTC(shown.year, shown.month + delta, 1));
    setShown({ year: date.getUTCFullYear(), month: date.getUTCMonth() });
  }

  const thisYear = Number(todayKey().slice(0, 4));
  const years = new Set<number>();
  for (let year = thisYear - YEARS_BACK; year <= thisYear + YEARS_AHEAD; year++) years.add(year);
  years.add(shown.year);

  return (
    <div className={cn("relative block text-sm font-semibold text-fg", className)}>
      <span>{label} {help}</span>
      {/* Carries the value and, when required, the browser's "fill this in" check; people use the button. */}
      {name && (
        <input
          ref={input}
          name={name}
          data-change-label={label}
          data-change-text={value ? formatFullDate(value) : ""}
          value={value}
          required={required}
          onChange={() => {}}
          tabIndex={-1}
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-3 h-px w-px opacity-0"
        />
      )}
      <Popover.Root
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (nextOpen) openAt(value || (min && min > todayKey() ? min : todayKey()));
        }}
      >
        <Popover.Trigger
          aria-label={`${label}: ${value ? formatFullDate(value) : "nav izvēlēts"}`}
          className="admin-field mt-1.5 flex w-full items-center justify-between gap-2 rounded-lg border border-line-strong bg-surface px-3 py-2 text-left text-sm font-normal tabular-nums text-fg outline-none focus-visible:border-brand data-popup-open:border-brand"
        >
          <span className={value ? undefined : "text-fg-subtle"}>{value ? formatFullDate(value) : "dd.mm.gggg"}</span>
          <CalendarDays className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6} align="start" className={CALENDAR_POSITIONER_CLASS}>
            <Popover.Popup className={CALENDAR_POPUP_CLASS}>
              <Popover.Title className="sr-only">{label}</Popover.Title>
              <div className="mb-3 flex items-center gap-1">
                <button type="button" aria-label="Iepriekšējais mēnesis" onClick={() => moveMonth(-1)} className={CALENDAR_NAV_CLASS}>
                  <ChevronLeft className="size-4" />
                </button>
                <select aria-label="Mēnesis" value={shown.month} onChange={(event) => setShown({ ...shown, month: Number(event.target.value) })} className={cn(CALENDAR_SELECT_CLASS, "flex-1")}>
                  {MONTHS.map((monthLabel, index) => <option key={monthLabel} value={index}>{monthLabel}</option>)}
                </select>
                <select aria-label="Gads" value={shown.year} onChange={(event) => setShown({ ...shown, year: Number(event.target.value) })} className={CALENDAR_SELECT_CLASS}>
                  {[...years].sort((a, b) => a - b).map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
                <button type="button" aria-label="Nākamais mēnesis" onClick={() => moveMonth(1)} className={CALENDAR_NAV_CLASS}>
                  <ChevronRight className="size-4" />
                </button>
              </div>
              <CalendarMonthGrid
                year={shown.year}
                month={shown.month}
                selectedKey={value || null}
                minKey={min}
                todayKey={todayKey()}
                onPick={(dateKey) => {
                  onChange(dateKey);
                  setOpen(false);
                }}
              />
              <button
                type="button"
                disabled={min !== undefined && todayKey() < min}
                onClick={() => {
                  onChange(todayKey());
                  setOpen(false);
                }}
                className="mt-3 h-control-lg w-full rounded-lg border border-line-strong text-sm font-semibold text-fg hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40"
              >
                Šodien
              </button>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {hint && <span className="mt-1 block text-xs font-normal text-fg-subtle">{hint}</span>}
    </div>
  );
}
