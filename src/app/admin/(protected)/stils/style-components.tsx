"use client";

import { AdminSearch } from "@/components/admin/admin-search";
import { AdminSwitch } from "@/components/admin/admin-switch";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { AliasesEditor } from "@/components/admin/aliases-editor";
import { ConnectionLink } from "@/components/admin/connection-link";
import { CountLabel } from "@/components/admin/count-label";
import { FormWithPreview } from "@/components/admin/form-preview";
import { GameLinesTable } from "@/components/admin/game-lines-table";
import { InternalOnlyNote } from "@/components/admin/internal-only-note";
import { JournalFeed, type JournalFeedEntry } from "@/components/admin/journal-feed";
import { JournalWho } from "@/components/admin/journal-words";
import { PersonPhoto } from "@/components/admin/person-photo";
import { RosterModeButton, RosterView } from "@/components/admin/roster-view";
import { RowStatusBadge } from "@/components/admin/preview/person-question";
import { PreviewRows } from "@/components/admin/preview/roster-preview";
import { RunAlert } from "@/components/admin/sync/run-alert";
import { NoLoadsLine, QuietRuns } from "@/components/admin/sync/run-groups";
import { ConnectStepBar } from "@/components/admin/sync/connect-step-bar";
import { TableScroll } from "@/components/admin/table-scroll";
import { TeamChecks } from "@/components/admin/team-checks";
import { buildRosterPlan, initialAnswers, previewLines, ROW_STATUS_LABELS, type RowStatus } from "@/lib/preview/roster-plan";

import { PLACEHOLDER_PHOTOS } from "./placeholder";
import { Section, Specimen } from "./section";

const nothing = () => {};
const answerNothing = async () => undefined;

const GAMES = [
  { id: -1, date: "2026-12-12", startTime: "12:00", status: "normal", home: "AFA Olaine", away: "Parauga komanda", score: "2 : 1", championship: "Parauga līga" },
  { id: -2, date: "2026-12-19", startTime: "15:30", status: "postponed", home: "Cita komanda", away: "AFA Olaine", score: null, championship: "Parauga līga" },
];
const TEAMS = [
  { id: 1, name: "Pirmā komanda", sportId: 1, sportName: "Futbols", isActive: true },
  { id: 2, name: "U13", sportId: 1, sportName: "Futbols", isActive: true },
];

const CHECKED_ROSTER = buildRosterPlan(
  { kind: "entry", entryId: -1 },
  previewLines("Parauga Spēlētājs 05.03.2010\nOtrs Paraugs"),
  { players: [{ id: -1, name: "Parauga Spēlētājs", birthdate: "2010-03-05", adminNote: null, status: "active", nameVariants: [] }], rosterRows: [] },
  { kind: "paste" },
);

const journalEntry = (id: number, createdAt: number, action: string, lines: JournalFeedEntry["words"]["lines"]): JournalFeedEntry => ({
  id,
  createdAt,
  who: { name: "Parauga lietotājs", note: null },
  words: { id, kind: "Spēle", name: "AFA Olaine – Parauga klubs", context: "Spēle", isPart: false, action, lines },
});
const JOURNAL_SAMPLE = [
  journalEntry(2, Date.UTC(2026, 4, 12, 15, 30), "mainīts", [{ type: "change", label: "Sākums", before: "10:00", after: "12:00" }]),
  journalEntry(1, Date.UTC(2026, 4, 11, 7, 5), "izveidota", [{ type: "value", label: "Vieta", value: "Parauga stadions" }]),
];

export function StyleComponents() {
  return (
    <>
      <Section id="tables" title="Tabulas">
        <Specimen name="Tabula" source="components/admin/game-lines-table.tsx; table-scroll.tsx"><GameLinesTable games={GAMES} /></Specimen>
        <Specimen name="Tukša tabula" source="components/admin/game-lines-table.tsx"><GameLinesTable games={[]} /></Specimen>
        <Specimen name="Šaura tabula ar foto" source="components/admin/table-scroll.tsx; person-photo.tsx">
          <TableScroll size="plain">
            <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
              <thead>
                <tr className="border-b border-slate-200 text-slate-400"><th className="p-4 font-semibold">Foto</th><th className="p-4 font-semibold">Vārds</th></tr>
              </thead>
              <tbody>
                <tr className="border-b border-slate-100 last:border-0">
                  <td className="p-4"><PersonPhoto src={null} name="Parauga Spēlētājs" /></td>
                  <td className="p-4 font-semibold text-club-navy">Parauga Spēlētājs</td>
                </tr>
                <tr className="border-b border-slate-100 last:border-0">
                  <td className="p-4"><PersonPhoto src={PLACEHOLDER_PHOTOS[0]} name="Cits Paraugs" /></td>
                  <td className="p-4 font-semibold text-club-navy">Cits Paraugs</td>
                </tr>
              </tbody>
            </table>
          </TableScroll>
        </Specimen>
      </Section>

      <Section id="cards" title="Kartītes un cilnes">
        <Specimen name="Kartīte" source="admin lapu sadaļas">
          <section className="rounded-xl bg-white p-6 shadow-sm">
            <h2 className="mb-2 text-lg font-extrabold text-club-navy">Sadaļas virsraksts</h2>
            <p className="mb-3 text-sm text-slate-600">Paskaidrojums zem virsraksta.</p>
            <p className="text-xs text-slate-400">Sīka piezīme.</p>
          </section>
        </Specimen>
        <Specimen name="Ielādes brīdinājums" source="components/admin/sync/run-alert.tsx">
          <RunAlert>neizdevās: avota lapa neatbild</RunAlert>
        </Specimen>
        <Specimen name="Ielāžu vēsture: rindas bez izmaiņām (atveramas) un laiks bez ielādēm" source="components/admin/sync/run-groups.tsx">
          <ul className="flex flex-col gap-3">
            <QuietRuns summary="01.05. 06:00 – 03.05. 18:00 · bez izmaiņām, 6 ielādes">
              <li className="py-2 font-semibold text-club-navy">03.05. 18:00 — bez izmaiņām</li>
              <li className="py-2 font-semibold text-club-navy">03.05. 06:00 — bez izmaiņām</li>
            </QuietRuns>
            <NoLoadsLine>04.05. 06:00 – 05.05. 18:00 · Ielāžu nebija</NoLoadsLine>
          </ul>
        </Specimen>
        <Specimen name="Cilnes" source="components/admin/admin-tabs.tsx">
          <AdminTabs active="a" tabs={[{ key: "a", label: "Pamati", href: "/admin/stils" }, { key: "b", label: "Sastāvs", href: "/admin/stils", count: 14 }, { key: "c", label: "Jautājumi", href: "/admin/stils", count: 2, attention: true }]} />
        </Specimen>
        <Specimen name="Pārslēgs" source="components/admin/admin-switch.tsx">
          <AdminSwitch label="Sezonas" active={1} onSelect={nothing} items={[{ key: 1, label: "2026" }, { key: 2, label: "2025", count: 3 }]} />
        </Specimen>
        <Specimen name="Meklēšana" source="components/admin/admin-search.tsx"><AdminSearch placeholder="Meklēt…" /></Specimen>
        <Specimen name="Komandu ķekši" source="components/admin/team-checks.tsx">
          <TeamChecks teams={TEAMS} checked={new Set([1])} onToggle={nothing} championshipSportId={1} />
        </Specimen>
        <Specimen name="Ārējie numuri un citi nosaukumi" source="components/admin/aliases-editor.tsx">
          <AliasesEditor aliases={[{ id: -1, kind: "name", sourceType: null, value: "Parauga nosaukums" }]} addAction={answerNothing} deleteAction={answerNothing} />
        </Specimen>
        <Specimen name="Veidlapa ar priekšskatījumu" source="components/admin/form-preview.tsx">
          <FormWithPreview form={<div className="rounded-xl bg-white p-6 text-sm shadow-sm">Veidlapa</div>} preview={<div className="rounded-xl bg-white p-6 text-sm shadow-sm">Priekšskatījums</div>} />
        </Specimen>
      </Section>

      <Section id="badges" title="Nozīmītes un skaitļi">
        <Specimen name="Skaitlis pie nosaukuma" source="components/admin/count-label.tsx">
          <div className="flex flex-wrap gap-6 text-base font-semibold text-club-navy">
            <span><CountLabel label="Parasts" count={12} /></span>
            <span><CountLabel label="Gaida" count={2} tone="attention" /></span>
            <span><CountLabel label="Atlasīti" count={3} total={25} /></span>
          </div>
        </Specimen>
        <Specimen name="Rindas statuss" source="components/admin/preview/person-question.tsx — RowStatusBadge">
          <div className="flex flex-wrap gap-2">
            {(Object.keys(ROW_STATUS_LABELS) as RowStatus[]).map((status) => <RowStatusBadge key={status} status={status} />)}
          </div>
        </Specimen>
        <Specimen name="Sastāvs skatīšanai un pogas «Labot», «Atcelt»" source="components/admin/roster-view.tsx">
          <div className="flex flex-col gap-3">
            <RosterView
              withPhotos
              help={null}
              empty=""
              onEdit={nothing}
              rows={[
                { id: -1, playerId: -1, name: "Parauga Spēlētājs", details: "05.03.2010.", number: 7, position: "Aizsargs", photoUrl: null },
                { id: -2, playerId: -1, name: "Otrs Paraugs", details: "01.02.2010. · aizgājis", number: null, position: null, photoUrl: null, isDimmed: true },
              ]}
            />
            <RosterModeButton label="Atcelt" onClick={nothing} />
          </div>
        </Specimen>
        <Specimen name="Ielīmētā saraksta pārbaude: skaidrās rindas sakļautas" source="components/admin/preview/roster-preview.tsx — PreviewRows">
          <div className="flex flex-col gap-3">
            <PreviewRows plan={CHECKED_ROSTER} answers={initialAnswers(CHECKED_ROSTER)} staleKeys={new Set()} reopened={new Set()} onAnswer={nothing} />
          </div>
        </Specimen>
        <Specimen name="Žurnāla lente pa dienām" source="components/admin/journal-feed.tsx">
          <JournalFeed entries={JOURNAL_SAMPLE} />
        </Specimen>
        <Specimen name="Kas mainīja, soļi, saite uz pieslēgumu" source="journal-words.tsx; sync/connect-step-bar.tsx; connection-link.tsx">
          <div className="flex flex-col gap-3 text-sm">
            <p><JournalWho name="Parauga lietotājs" note="administrators" /></p>
            <ConnectStepBar current={2} />
            <p><ConnectionLink entryId={-1}>Pieslēgums</ConnectionLink></p>
          </div>
        </Specimen>
      </Section>

      <Section id="notices" title="Paziņojumi">
        <Specimen name="Uzmanību" source="components/admin/team-checks.tsx">
          <p className="rounded-lg bg-club-red/10 px-3 py-2 text-sm text-club-red">Uzmanību: saglabāt var, bet pārbaudiet.</p>
        </Specimen>
        <Specimen name="Svarīgs brīdinājums" source="app/admin/(protected)/diagnostika/page.tsx">
          <p className="rounded-lg bg-club-gray-light p-3 text-sm font-semibold text-club-red">Fails satur personas datus.</p>
        </Specimen>
        <Specimen name="Kļūda" source="components/admin/confirm-dialog.tsx"><p className="font-semibold text-club-red">Saglabāt neizdevās.</p></Specimen>
        <Specimen name="Tikai iekšējai lietošanai" source="components/admin/internal-only-note.tsx"><InternalOnlyNote>Mājaslapā to nerāda.</InternalOnlyNote></Specimen>
        <Specimen name="Tukšs saraksts" source="admin sarakstu lapas">
          <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Vēl nav neviena ieraksta.</p>
        </Specimen>
      </Section>
    </>
  );
}
