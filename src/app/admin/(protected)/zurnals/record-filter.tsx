"use client";

import { useState } from "react";

import { TextLink } from "@/components/admin/text-link";
import { cn } from "@/lib/utils";

// «Tabula» of the journal's filter form and, when the journal shows one record only, that record by name. A record is
// chosen by clicking its name in the table (the address carries its table and number), so no number is ever typed.

export function RecordFilter({ tables, table, record, fieldClass }: {
  tables: { value: string; label: string }[];
  table: string;
  /** The one record shown: its number in the table, its name and the address without it. */
  record: { key: string; name: string; clearHref: string } | null;
  fieldClass: string;
}) {
  const [chosen, setChosen] = useState(table);
  return (
    <>
      <label className="block text-sm font-semibold text-club-navy">
        Tabula
        <select name="tabula" value={chosen} onChange={(event) => setChosen(event.target.value)} className={cn(fieldClass, "block")}>
          <option value="">visas</option>
          {tables.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      {/* A record belongs to its table: choosing another table lets it go. */}
      {record && chosen === table && (
        <div className="min-w-0 max-w-full pb-2 text-sm text-club-navy">
          <input type="hidden" name="ieraksts" value={record.key} />
          <span className="block font-semibold">Ieraksts</span>
          <span className="mr-3 break-words">{record.name}</span>
          <TextLink href={record.clearHref} className="text-club-red">Rādīt visus ierakstus</TextLink>
        </div>
      )}
    </>
  );
}
