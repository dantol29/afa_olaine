"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { CountLabel } from "@/components/admin/count-label";
import { TableScroll } from "@/components/admin/table-scroll";
import { saveSourceCheck } from "@/app/admin/(protected)/ielade/actions";
import { PRIMARY_BUTTON, QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { HelpTip } from "@/components/admin/help-tip";
import { runHref } from "@/lib/admin-sync/run-href";
import { PREVIEW_STATE_LABELS, type PreviewState, type SourcePreview } from "@/lib/sync/preview/source-preview";

// What the check of one source found, and «Saglabāt»: a window says what will be written; after it the run's page
// opens. If the source or the database changed since the check, nothing is written and the list is read anew.
// A refusal is told in the window and stays on the page after it.

const STATE_CLASSES: Readonly<Record<PreviewState, string>> = {
  new: "text-emerald-700", differs: "text-amber-700", waiting: "text-amber-700", duplicate: "text-amber-700",
  suggestion: "text-blue-700", missing: "text-red-700", ignored: "text-slate-500", same: "text-slate-500",
};

function Summary({ counts }: { counts: SourcePreview["counts"] }) {
  const lines: [string, number][] = [
    ["Jaunas spēles", counts.newGames], ["Mainītas spēles", counts.changedGames], ["Jauni jautājumi", counts.questions],
    ["Jauni ieteikumi", counts.suggestions], ["Jauni spēlētāji pieteikumā", counts.rosterAdded],
    ["Mainīti pieteikuma ieraksti", counts.rosterChanged], ["Jauni pretinieku logo", counts.logos],
  ];
  const shown = lines.filter(([, value], index) => index < 3 || value > 0);
  return (
    <>
      <ul className="list-disc pl-5">{shown.map(([label, value]) => <li key={label}>{label}: {value}</li>)}</ul>
      {counts.protocols > 0 && (
        <p className="mt-2 text-slate-500">Saglabājot tiks nolasīti arī protokoli: {counts.protocols}. Tie var pievienot vēl izmaiņas un jautājumus.</p>
      )}
    </>
  );
}

export function SourceCheck({ sourceId, preview, runningSince }: { sourceId: number; preview: SourcePreview; runningSince: string | null }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [saving, startSave] = useTransition();
  const [reading, startRead] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  // What was checked is no longer what would be written, or the answer never came: closing is all there is to do.
  const [spent, setSpent] = useState(false);

  const save = () => startSave(async () => {
    setMessage(null);
    setSpent(false);
    try {
      const outcome = await saveSourceCheck({ sourceId, fingerprint: preview.fingerprint });
      if (outcome.ok && outcome.runId !== undefined) {
        setConfirming(false);
        router.push(runHref(outcome.runId, outcome.sourceIds));
        return;
      }
      setMessage(outcome.message);
      if (outcome.stale) {
        setSpent(true);
        router.refresh();
      }
    } catch {
      // The answer did not arrive; the save may have started all the same.
      setSpent(true);
      setMessage("Atbilde netika saņemta: saglabāšana, iespējams, tomēr sākta. Pirms mēģināt vēlreiz, skatiet Ielāde → Vēsture.");
      router.refresh();
    }
  });

  return (
    <div className="text-sm text-club-navy">
      {runningSince && <p role="status" className="mb-3 bg-amber-50 p-3 text-amber-700">Pašlaik notiek ielāde (kopš {runningSince}): saglabāt varēs, kad tā beigsies.</p>}
      {preview.partial && <p className="mb-3 bg-amber-50 p-3 text-amber-700">Saraksts nolasīts daļēji: tajā var trūkt spēļu.</p>}
      {preview.problems.length > 0 && <p className="mb-3 text-amber-700">{preview.problems.join("; ")}</p>}
      <p className="mb-3 text-slate-500">Rindas avota sarakstā: {preview.listed}; mūsu spēles zemāk: {preview.rows.length}.</p>

      {preview.rows.length === 0 ? (
        <p className="rounded-xl bg-white p-6 text-center text-slate-400 shadow-sm">Sarakstā nav atpazīta neviena mūsu spēle.</p>
      ) : (
        <TableScroll>
          <table className="w-full overflow-hidden rounded-xl bg-white text-left shadow-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-400">
                <th className="p-3 font-semibold">Kad</th><th className="p-3 font-semibold">Spēle</th>
                <th className="p-3 font-semibold">Rezultāts</th><th className="p-3 font-semibold">Stāvoklis <HelpTip topic="check.stateColumn" label="Stāvoklis" /></th>
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((row) => (
                <tr key={row.key} className="border-b border-slate-100 align-top last:border-0">
                  <td className="whitespace-nowrap p-3 text-slate-500">{row.date} {row.time ?? "--:--"}</td>
                  <td className="p-3">
                    <span className="font-semibold">{row.home} – {row.away}</span>
                    {row.venue && <span className="block text-xs text-slate-500">{row.venue}</span>}
                  </td>
                  <td className="p-3">{row.score ?? "—"}</td>
                  <td className="p-3">
                    <span className={`font-semibold ${STATE_CLASSES[row.state]}`}>{PREVIEW_STATE_LABELS[row.state]}</span>
                    {row.notes.map((note) => <span key={note} className="block text-xs text-slate-500">{note}</span>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}

      {preview.asks.length > 0 && (
        <section aria-label="Jautājumi, kas radīsies" className="mt-6">
          <h2 className="mb-2 text-lg font-extrabold"><CountLabel label="Jautājumi un ieteikumi, kas radīsies" count={preview.asks.length} /></h2>
          <ul className="list-disc pl-5 text-slate-600">{preview.asks.map((ask, index) => <li key={`${index}-${ask}`}>{ask}</li>)}</ul>
        </section>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1">
          <button type="button" className={PRIMARY_BUTTON} disabled={saving || reading} onClick={() => { setMessage(null); setSpent(false); setConfirming(true); }}>Saglabāt</button>
          <HelpTip topic="check.save" label="Saglabāt" />
        </span>
        <button type="button" className={QUIET_BUTTON} disabled={saving || reading} onClick={() => { setMessage(null); startRead(() => router.refresh()); }}>
          {reading ? "Lasa avotu..." : "Pārbaudīt vēlreiz"}
        </button>
        {message && <p role="alert" className="font-semibold text-club-red">{message}</p>}
      </div>

      <ConfirmDialog
        open={confirming}
        title="Saglabāt datubāzē?"
        confirmLabel="Saglabāt"
        pendingLabel="Pārbauda un saglabā..."
        pending={saving}
        error={message}
        blocked={spent && !saving ? message : null}
        onConfirm={save}
        onClose={() => setConfirming(false)}
      >
        <div>
          <p className="mb-2">Tiks ierakstīts:</p>
          <Summary counts={preview.counts} />
        </div>
      </ConfirmDialog>
    </div>
  );
}
