import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import type { ReactNode } from "react";

import { AdminTabs } from "@/components/admin/admin-tabs";
import { RecordHistory } from "@/components/admin/record-history";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { tableName } from "@/lib/write/table-keys";

// The card of a record that has nothing but its form: heading, «Pamati» (the form) and «Vēsture». Cards with lists of
// their own lay out more tabs themselves.

export async function RecordCard({ title, subtitle, basePath, table, recordId, tab, children }: {
  title: string;
  subtitle?: ReactNode;
  /** The card's address without the `tab` parameter. */
  basePath: string;
  table: SQLiteTable;
  recordId: number;
  tab: string | string[] | undefined;
  /** The form of «Pamati». */
  children: ReactNode;
}) {
  const active = tab === "vesture" ? "vesture" : "pamati";
  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">{title}</h1>
      {subtitle && <p className="mb-4 text-sm text-slate-500">{subtitle}</p>}
      <AdminTabs active={active} tabs={[
        { key: "pamati", label: "Pamati", href: basePath },
        { key: "vesture", label: "Vēsture", href: `${basePath}?tab=vesture` },
      ]} />
      {active === "pamati" ? children : <RecordHistory card={{ table: tableName(table), key: String(recordId) }} rows={await loadRecordHistory(table, recordId)} />}
    </div>
  );
}
