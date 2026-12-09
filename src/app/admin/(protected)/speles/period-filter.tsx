"use client";

import { useState } from "react";

import { DateField } from "@/components/admin/date-field";

// "No" and "Līdz" of the games list: dates picked from the calendar, as in every admin form, sent as "YYYY-MM-DD"
// in the list's address. Either may stay empty.

export function PeriodFilter({ from, to }: { from: string; to: string }) {
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  return (
    <>
      <div className="flex items-end gap-1">
        <DateField name="no" label="No" value={start} onChange={setStart} className="w-40" />
        {start && <button type="button" onClick={() => setStart("")} aria-label="Notīrīt datumu „No”" className="pb-2 text-xs font-semibold text-slate-500 hover:text-club-navy">×</button>}
      </div>
      <div className="flex items-end gap-1">
        <DateField name="lidz" label="Līdz" value={end} onChange={setEnd} min={start || undefined} className="w-40" />
        {end && <button type="button" onClick={() => setEnd("")} aria-label="Notīrīt datumu „Līdz”" className="pb-2 text-xs font-semibold text-slate-500 hover:text-club-navy">×</button>}
      </div>
    </>
  );
}
