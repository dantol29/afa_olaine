"use client";

import { useState, useTransition } from "react";

import { compareGoalsWithLff } from "@/app/admin/(protected)/ielade/actions";
import { AdminDialog } from "@/components/admin/admin-dialog";
import { Busy } from "@/components/admin/spinner";
import { TableScroll } from "@/components/admin/table-scroll";
import type { GoalsComparison } from "@/lib/admin-sync-data";

// «Salīdzināt vārtus ar LFF»: the whole comparison lives in a window. The team page is read when it opens; nothing is
// written.

const STATUS_LABELS: Readonly<Record<string, string>> = { same: "sakrīt", differs: "atšķiras", sourceOnly: "tikai avotā", oursOnly: "tikai pie mums" };

function Table({ result }: { result: GoalsComparison }) {
  if ("error" in result) return <p role="alert" className="font-semibold text-club-red">{result.error}</p>;
  if (result.rows.length === 0) return <p className="text-slate-500">Vārtu nav ne avotā, ne protokolos.</p>;
  return (
    <TableScroll>
      <table className="w-full border border-slate-200 text-left">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-2 font-semibold">Spēlētājs</th><th className="p-2 font-semibold">LFF vārti</th>
            <th className="p-2 font-semibold">Mūsu protokolos</th><th className="p-2 font-semibold">Stāvoklis</th>
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row) => (
            <tr key={`${row.name}-${row.status}`} className={row.status === "same" ? "border-b border-slate-100" : "border-b border-slate-100 bg-club-red/5"}>
              <td className="p-2">{row.name}</td><td className="p-2">{row.source ?? "—"}</td><td className="p-2">{row.ours ?? "—"}</td>
              <td className="p-2 text-slate-500">{STATUS_LABELS[row.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export function GoalsCompareButton({ sourceId, name }: { sourceId: number; name: string }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<GoalsComparison | null>(null);

  const compare = () => {
    setOpen(true);
    setResult(null);
    startTransition(async () => {
      try {
        setResult(await compareGoalsWithLff(sourceId));
      } catch {
        setResult({ error: "Neizdevās: mēģiniet vēlreiz." });
      }
    });
  };

  return (
    <>
      <button type="button" onClick={compare} className="text-xs font-semibold text-club-red hover:underline">Salīdzināt vārtus ar LFF</button>
      <AdminDialog open={open} title={`Salīdzināt vārtus ar LFF: ${name}`} onClose={() => setOpen(false)}>
        {pending || result === null ? <p role="status" className="text-slate-500"><Busy>Lasa LFF lapu…</Busy></p> : <Table result={result} />}
      </AdminDialog>
    </>
  );
}
