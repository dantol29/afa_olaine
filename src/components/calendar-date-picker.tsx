"use client";

import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

import { CalendarMonthGrid, MONTHS, dateKeyOf } from "@/components/calendar-month-grid";
import { CALENDAR_NAV_CLASS, CALENDAR_POPUP_CLASS, CALENDAR_POSITIONER_CLASS, CALENDAR_SELECT_CLASS } from "@/lib/calendar-popup-style";
import { cn } from "@/lib/utils";

export function CalendarDatePicker({ value, onSelect }: {
  value: Date;
  onSelect: (date: Date) => void;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(value.getUTCMonth());
  const [year, setYear] = useState(String(value.getUTCFullYear()));
  const numericYear = Number(year);
  const validYear = /^\d{4}$/.test(year) && numericYear >= 100 && numericYear <= 9998;

  function moveMonth(delta: number) {
    const date = new Date(Date.UTC(numericYear, month + delta, 1));
    if (date.getUTCFullYear() < 100 || date.getUTCFullYear() > 9998) return;
    setMonth(date.getUTCMonth());
    setYear(String(date.getUTCFullYear()).padStart(4, "0"));
  }

  return (
    <Popover.Root open={open} onOpenChange={(nextOpen) => {
      setOpen(nextOpen);
      if (nextOpen) {
        setMonth(value.getUTCMonth());
        setYear(String(value.getUTCFullYear()).padStart(4, "0"));
      }
    }}>
      <Popover.Trigger aria-label="Izvēlēties datumu" className="flex size-control-md shrink-0 items-center justify-center gap-2 rounded-full bg-surface-raised text-sm font-semibold text-fg transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-brand sm:w-auto sm:px-4">
        <CalendarDays className="size-4" aria-hidden="true" />
        <span className="hidden sm:inline">Izvēlēties datumu</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={8} align="end" className={CALENDAR_POSITIONER_CLASS}>
          <Popover.Popup className={CALENDAR_POPUP_CLASS}>
            <Popover.Title className="mb-3 text-sm font-semibold">Pāriet uz datumu</Popover.Title>
            <div className="mb-3 flex items-center gap-1">
              <button type="button" aria-label="Iepriekšējais mēnesis" disabled={!validYear} onClick={() => moveMonth(-1)} className={CALENDAR_NAV_CLASS}><ChevronLeft className="size-4" /></button>
              <select aria-label="Mēnesis" value={month} onChange={(event) => setMonth(Number(event.target.value))} className={cn(CALENDAR_SELECT_CLASS, "flex-1")}>
                {MONTHS.map((label, index) => <option key={label} value={index}>{label}</option>)}
              </select>
              <input aria-label="Gads" type="text" inputMode="numeric" maxLength={4} value={year} onChange={(event) => setYear(event.target.value.replace(/\D/g, ""))} className={cn(CALENDAR_SELECT_CLASS, "w-14 min-w-14 px-1 text-center tabular-nums")} />
              <button type="button" aria-label="Nākamais mēnesis" disabled={!validYear} onClick={() => moveMonth(1)} className={CALENDAR_NAV_CLASS}><ChevronRight className="size-4" /></button>
            </div>
            {validYear && (
              <CalendarMonthGrid
                year={numericYear}
                month={month}
                selectedKey={dateKeyOf(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())}
                onPick={(dateKey) => {
                  onSelect(new Date(`${dateKey}T00:00:00Z`));
                  setOpen(false);
                }}
              />
            )}
            {!validYear && <p role="status" className="py-4 text-sm text-fg-subtle">Ievadiet četrciparu gadu (0100–9998).</p>}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
