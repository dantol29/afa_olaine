import { CountLabel } from "@/components/admin/count-label";
import { TableScroll } from "@/components/admin/table-scroll";
import { TextLink } from "@/components/admin/text-link";
import { ProposalsBoard } from "@/components/admin/sync/proposals-board";
import { HelpTip } from "@/components/admin/help-tip";
import { JournalLines, JournalSubject } from "@/components/admin/journal-words";
import { loadConnectionNames } from "@/lib/admin-journal";
import { ACTOR_LABELS, formatJournalTime } from "@/lib/admin-journal-format";
import { CHANGES_LIMIT, countOpenProposals, loadQuestionBoard, loadUnfinishedConnections, type RunDetail } from "@/lib/admin-sync-data";
import { rigaIsoDate } from "@/lib/admin-sync/run-format";
import { loadJournalEntries } from "@/lib/journal-words/lookup";

// The questions and changes under a run, shared by Ielāde → Pārbaude (the latest run, all open questions) and the
// page of one run (that run's questions).

/** `ofRun`: only the questions of that run's connections. */
export async function Questions({ ofRun }: { ofRun?: RunDetail }) {
  const [{ cards, options }, allUnfinished, names] = await Promise.all([loadQuestionBoard(ofRun?.sourceIds), loadUnfinishedConnections(), loadConnectionNames()]);
  const unfinished = allUnfinished.filter((id) => !ofRun || ofRun.sourceIds.includes(id));
  return (
    <section id="jautajumi" aria-label="Jautājumi" className="mb-8">
      <h2 className="mb-3 text-lg font-extrabold text-club-navy"><CountLabel label="Jautājumi" count={cards.length} tone="attention" /> <HelpTip topic="ielade.questionsAndSuggestions" label="Jautājumi" /></h2>
      {ofRun && <p className="mb-3 text-xs text-slate-500">Rādīti šīs ielādes pieslēgumu atvērtie jautājumi. <TextLink href="/admin/ielade/parbaude" className="font-semibold text-club-red">Rādīt visus</TextLink></p>}
      {unfinished.map((id) => (
        <p key={id} className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-slate-700">
          Pieslēgšana nav pabeigta: {names.get(id) ?? `avots ${id}`}.{" "}
          <TextLink href={`/admin/ielade/pieslegt/${id}`} className="font-semibold text-club-red">Turpināt pieslēgšanu</TextLink>
        </p>
      ))}
      <ProposalsBoard cards={cards} options={options} batch empty="Atvērtu jautājumu nav." />
    </section>
  );
}

export async function Changes({ detail }: { detail: RunDetail | undefined }) {
  const counts = await countOpenProposals();
  const words = await loadJournalEntries(detail?.changes ?? []);
  return (
    <section aria-label="Izmaiņas" className="mb-8">
      <h2 className="mb-3 text-lg font-extrabold text-club-navy">
        <CountLabel label="Izmaiņas" count={detail?.changes.length ?? 0} isCapped={detail?.hasMoreChanges} />{" "}
        <HelpTip topic="run.changes" label="Izmaiņas" />
      </h2>
      {counts.suggestions > 0 && (
        <p className="mb-3 text-sm text-slate-600">
          Tikai ieteikums, nekas nav mainīts:{" "}
          <TextLink href="/admin/ielade/ieteikumi" className="font-semibold text-club-red">
            <CountLabel label="Atvērt ieteikumus" count={counts.suggestions} tone="attention" />
          </TextLink>
        </p>
      )}
      {detail && detail.changes.length > 0 ? (
        // Closed at first: the questions above are the work, the changes are for looking up.
        <details>
          <summary className="mb-3 cursor-pointer text-sm font-semibold text-club-red">Rādīt izmaiņu tabulu</summary>
          <TableScroll size="wide">
            <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
              <thead>
                <tr className="border-b border-slate-200 text-slate-400">
                  <th className="p-3 font-semibold">Kad</th><th className="p-3 font-semibold">Ko</th><th className="p-3 font-semibold">Izmaiņas</th>
                </tr>
              </thead>
              <tbody>
                {detail.changes.map((row, index) => (
                  <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
                    <td className="whitespace-nowrap p-3 text-slate-500">{formatJournalTime(row.createdAt)}<span className="block text-xs">{ACTOR_LABELS[row.actor]} · {row.connection}</span></td>
                    <td className="p-3"><JournalSubject entry={words[index]} /></td>
                    <td className="p-3 text-xs text-slate-500"><JournalLines entry={words[index]} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </details>
      ) : <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-400 shadow-sm">Šajā ielādē izmaiņu nebija.</p>}
      {detail?.hasMoreChanges && <p className="mt-2 text-xs text-slate-400">Rādītas pirmās {CHANGES_LIMIT} izmaiņas. Pārējās skatiet <TextLink href={`/admin/zurnals?kas=sync&no=${rigaIsoDate(detail.run.startedAt)}&lidz=${rigaIsoDate(detail.run.finishedAt ?? detail.run.startedAt)}`} className="font-semibold text-club-red">žurnālā</TextLink>.</p>}
      <p className="mt-2 text-xs text-slate-400">Atbildes, ko devāt jautājumiem, žurnālā ir ierakstītas kā pieslēguma darbs, bet ārpus ielādes laika: tās redzamas žurnālā pie attiecīgās spēles.</p>
    </section>
  );
}
