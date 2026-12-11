"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const OPTION_CLASS = "min-h-10 rounded-none font-heading text-[18px] uppercase data-highlighted:bg-white data-highlighted:text-[#050505] data-selected:text-[#fbb040] [&_svg]:text-[#fbb040]";

/** The year filter of /speles and /kalendars, "2026. gads", in the look of the team filter beside it. */
export function YearFilterSelect({ years, year, onChange }: { years: readonly number[]; year: number; onChange: (year: number) => void }) {
  return (
    <Select<string> value={String(year)} onValueChange={(value) => { if (value) onChange(Number(value)); }}>
      <SelectTrigger aria-label="Gads" className="min-h-12 w-full max-w-full rounded-none border border-white/40 bg-[#050505] px-4 py-3 font-heading text-[18px] font-semibold uppercase leading-none text-white hover:border-white hover:bg-[#050505] focus-visible:ring-2 focus-visible:ring-[#fbb040] sm:w-auto sm:min-w-48 sm:px-7 sm:text-[22px]">
        <SelectValue>{(value: string) => `${value}. gads`}</SelectValue>
      </SelectTrigger>
      <SelectContent sideOffset={4} className="rounded-none border border-white/40 bg-[#121212] p-1 text-white shadow-xl">
        {years.map((item) => <SelectItem key={item} value={String(item)} className={OPTION_CLASS}>{item}. gads</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
