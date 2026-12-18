"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { CountLabel } from "@/components/admin/count-label";
import { TableScroll } from "@/components/admin/table-scroll";
import { saveSourceCheck } from "@/app/admin/(protected)/ielade/actions";
import { PRIMARY_BUTTON, QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { HelpTip } from "@/components/admin/help-tip";
import { formatFullDate } from "@/lib/date-display";
import { Busy } from "@/components/admin/spinner";
import { questionCountsText } from "@/lib/admin-sync/questions";
import { runHref } from "@/lib/admin-sync/run-href";
import { PREVIEW_STATE_LABELS, type PreviewState, type SourcePreview } from "@/lib/sync/preview/source-preview";

// What the check of one source found, and «Saglabāt»: a window says what will be written; after it the run's page
// opens. If the source or the database changed since the check, nothing is written and the list is read anew.
// A refusal is told in the window and stays on the page after it.

const STATE_CLASSES: Readonly<Record<PreviewState, string>> = {
  new: "text-success", differs: "text-warning", linked: "text-fg-subtle", waiting: "text-warning", duplicate: "text-warning",
  suggestion: "text-info", missing: "text-danger", ignored: "text-fg-subtle", same: "text-fg-subtle",
};

/** What a save writes, in one line above the table: the rows alone can all say «Jau ir» while something still waits. */
function topLine({ counts, rows }: SourcePreview): string {
  const parts: [string, number][] = [
    ["jaunas spēles", counts.newGames], ["mainītas spēles", counts.changedGames],
    ["spēles piesaista avotam", rows.filter((row) => row.state === "linked").length],
    ["jautājumi", counts.questions], ["ieteikumi", counts.suggestions], ["jauni spēlētāji pieteikumā", counts.rosterAdded],
    ["mainīti pieteikuma ieraksti", counts.rosterChanged], ["pretinieku logo", counts.logos],
  ];
  const written = parts.filter(([, value]) => value > 0).map(([label, value]) => `${label}: ${value}`).join(" · ");
  const found = written === "" ? "Nekas jauns nav atrasts." : `Saglabājot tiks ierakstīts — ${written}.`;
  return counts.protocols > 0 ? `${found} Vēl jānolasa protokoli: ${counts.protocols}.` : found;
}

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
        <p className="mt-2 text-fg-subtle">Saglabājot tiks nolasīti arī protokoli: {counts.protocols}. Tie var pievienot vēl izmaiņas un jautājumus.</p>
      )}
    </>
  );
}

export function SourceCheck({ sourceId, preview, runningSince, wizardHref }: {
  sourceId: number; preview: SourcePreview; runningSince: string | null;
  /** While the source is being connected the save leads on to the next step, not to the run's page. */
  wizardHref?: string;
}) {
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
        router.push(wizardHref ? `${wizardHref}?run=${outcome.runId}` : runHref(outcome.runId, outcome.sourceIds));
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

  // Rows say «Gaida atbildi», but a question can be answered only once it is stored.
  const waits = preview.counts.questions > 0 || preview.rows.some((row) => row.state === "waiting");
  const saveControl = (
    <span className="inline-flex items-center gap-1">
      <button type="button" className={PRIMARY_BUTTON} disabled={saving || reading} onClick={() => { setMessage(null); setSpent(false); setConfirming(true); }}>Saglabāt</button>
      <HelpTip topic="check.save" label="Saglabāt" />
    </span>
  );

  return (
    <div className="text-sm text-fg">
      {runningSince && <p role="status" className="mb-3 bg-warning-soft p-3 text-warning">Pašlaik notiek ielāde (kopš {runningSince}): saglabāt varēs, kad tā beigsies.</p>}
      {preview.partial && <p className="mb-3 bg-warning-soft p-3 text-warning">Saraksts nolasīts daļēji: tajā var trūkt spēļu.</p>}
      {preview.warning && <p className="mb-3 bg-warning-soft p-3 text-warning">{preview.warning}</p>}
      {preview.problems.length > 0 && <p className="mb-3 text-warning">{preview.problems.join("; ")}</p>}
      <p className="mb-3 text-fg-subtle">Rindas avota sarakstā: {preview.listed}; mūsu spēles zemāk: {preview.rows.length}.</p>
      <p className="mb-3 font-semibold">{topLine(preview)}</p>
      {saving && <p role="status" className="mb-3 font-semibold"><Busy>Pārbauda avotu vēlreiz un sāk saglabāšanu…</Busy></p>}
      {waits && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <p className="font-semibold">
            {preview.questionKinds.length > 0 ? `Pēc „Saglabāt” būs jāatbild: ${questionCountsText(preview.questionKinds)}.` : "Atbildēt varēs pēc „Saglabāt”."}
          </p>
          {saveControl}
        </div>
      )}

      {preview.rows.length === 0 ? (
        <p className="rounded-xl bg-surface p-6 text-center text-fg-subtle shadow-sm">Sarakstā nav atpazīta neviena mūsu spēle.</p>
      ) : (
        <TableScroll>
          <table className="w-full overflow-hidden rounded-xl bg-surface text-left shadow-sm">
            <thead>
              <tr className="border-b border-line-strong text-fg-subtle">
                <th className="p-3 font-semibold">Kad</th><th className="p-3 font-semibold">Spēle</th>
                <th className="p-3 font-semibold">Rezultāts</th><th className="p-3 font-semibold"><span className="whitespace-nowrap">Stāvoklis <HelpTip topic="check.stateColumn" label="Stāvoklis" /></span></th>
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((row) => (
                <tr key={row.key} className="border-b border-line align-top last:border-0">
                  <td className="whitespace-nowrap p-3 text-fg-subtle">{formatFullDate(row.date)} {row.time ?? "--:--"}</td>
                  <td className="p-3">
                    <span className="font-semibold">{row.home} – {row.away}</span>
                    {row.venue && <span className="block text-xs text-fg-subtle">{row.venue}</span>}
                  </td>
                  <td className="p-3">{row.score ?? "—"}</td>
                  <td className="p-3">
                    <span className={`font-semibold ${STATE_CLASSES[row.state]}`}>{PREVIEW_STATE_LABELS[row.state]}</span>
                    {row.notes.map((note) => <span key={note} className="block text-xs text-fg-subtle">{note}</span>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}

      {preview.asks.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-lg font-extrabold"><CountLabel label="Jautājumi un ieteikumi, kas radīsies" count={preview.asks.length} /></summary>
          <ul className="mt-2 list-disc pl-5 text-fg-subtle">{preview.asks.map((ask, index) => <li key={`${index}-${ask}`}>{ask}</li>)}</ul>
        </details>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {saveControl}
        <button type="button" className={QUIET_BUTTON} disabled={saving || reading} onClick={() => { setMessage(null); startRead(() => router.refresh()); }}>
          {reading ? <Busy>Lasa avotu...</Busy> : "Pārbaudīt vēlreiz"}
        </button>
        {message && <p role="alert" className="font-semibold text-brand">{message}</p>}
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
