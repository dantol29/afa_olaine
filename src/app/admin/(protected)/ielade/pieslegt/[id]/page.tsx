import { notFound } from "next/navigation";

import { AdminLink } from "@/components/admin/admin-link";
import { TextLink } from "@/components/admin/text-link";
import { ConnectStepBar } from "@/components/admin/sync/connect-step-bar";
import { ProposalsBoard } from "@/components/admin/sync/proposals-board";
import { StartRunButton } from "@/components/admin/sync/run-all-button";
import { RunRefresh } from "@/components/admin/sync/run-refresh";
import { Busy } from "@/components/admin/spinner";
import type { HelpKey } from "@/lib/admin-help-texts";
import { requireAdmin } from "@/lib/admin-session";
import { type ConnectionWizard, loadConnectionRows, loadConnectionWizard, loadQuestionBoard } from "@/lib/admin-sync-data";
import { stepOfKind } from "@/lib/admin-sync/connect-steps";
import { runHref } from "@/lib/admin-sync/run-href";
import { sourceTypeLabel } from "@/lib/source-types";

import { loadConnectionNow } from "../../actions";
import { IeladeTabs } from "../../ielade-tabs";
import { RunView } from "../../parbaude/run-view";

// Ielāde → pieslēgt: connecting one source step by step. The step is read from the stored questions and loads, so the
// page can be reloaded or left at any moment; nothing is started by opening it.

const PRIMARY_LINK = "inline-block rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark";
const QUIET_LINK = "inline-block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy transition hover:border-club-red";
const BOX = "mb-5 rounded-xl bg-white p-5 text-sm text-slate-700 shadow-sm";

const isOne = (count: number) => count % 10 === 1 && count % 100 !== 11;
const gamesText = (count: number) => `${count} ${isOne(count) ? "spēle" : "spēles"}`;

type SearchParams = Record<string, string | string[] | undefined>;

export default async function ConnectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  await requireAdmin();
  const sourceId = Number((await params).id);
  const query = await searchParams;
  const runId = typeof query.run === "string" && /^\d+$/.test(query.run) ? Number(query.run) : null;
  const connections = await loadConnectionRows();
  const connection = connections.find((row) => row.id === sourceId);
  if (!connection) notFound();
  const state = await loadConnectionWizard(sourceId, runId);
  const { running, readsThis, step } = state;
  const peopleLeft = state.counts[5].total - state.counts[5].answered;
  const finished = !readsThis && step === 5 && (peopleLeft === 0 || query.pabeigts === "1");
  const here = `/admin/ielade/pieslegt/${sourceId}`;
  const label = `${sourceTypeLabel(connection.type)} · ${connection.entryName}`;

  const loadButton = (text: string, help?: HelpKey) => (
    <StartRunButton
      label={text} help={help} stayAt={here} action={loadConnectionNow.bind(null, sourceId)} sources={[{ id: sourceId, label }]}
      blocked={running ? "Pašlaik notiek cita ielāde: pagaidiet, līdz tā beidzas." : null}
    />
  );

  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
      <IeladeTabs active="parbaude" />
      <h2 className="text-lg font-extrabold text-club-navy">Pieslēgšana: {label}</h2>
      <p className="mb-3 text-sm text-slate-500">{connection.championshipName} · Lapu var aizvērt un pārlādēt: solis saglabājas.</p>
      <ConnectStepBar current={step} counts={state.counts} finished={finished} games={state.waiting?.games ?? null} />

      {readsThis && running ? (
        <RunView detail={running} planned={[sourceId]} connections={connections} progressOnly />
      ) : (
        <>
          {running && (
            <p role="status" className="mb-3 text-sm font-semibold text-amber-700">
              <Busy className="mr-2">Notiek cita ielāde.</Busy>
              <TextLink href={runHref(running.run.id, running.sourceIds)} className="font-semibold text-club-red">Skatīt gaitu</TextLink>
              <RunRefresh />
            </p>
          )}
          {state.trouble && (
            <section role="alert" className="mb-5 rounded-xl border-2 border-amber-400 bg-amber-50 p-5 text-sm text-slate-700">
              <p className="mb-1 font-extrabold text-club-navy">
                {state.trouble === "error" ? "Pēdējā ielāde neizdevās." : state.trouble === "partial" ? "Pēdējā ielāde pabeigta tikai daļēji." : "Pēdējā ielāde tika pārtraukta."}
              </p>
              {state.troubleText && <p className="mb-2 break-words">{state.troubleText}</p>}
              {/* Step 4 has its own button; one is enough. */}
              {step !== 4 && loadButton("Ielādēt vēlreiz")}
            </section>
          )}

          {step === 1 && (
            <section className={BOX}>
              <p className="mb-3">Šis avots vēl nav ielādēts. Pārbaudiet saiti un nospiediet «Saglabāt».</p>
              <AdminLink href={`/admin/ielade/parbaude/avots/${sourceId}`} className={PRIMARY_LINK}>Pārbaudīt un saglabāt</AdminLink>
            </section>
          )}
          {(step === 2 || step === 3) && <Questions key={step} sourceId={sourceId} step={step} />}
          {step === 4 && <CreateGames state={state} button={loadButton(state.trouble ? "Mēģināt vēlreiz" : "Izveidot spēles", "connect.createGames")} />}
          {step === 5 && !finished && (
            <>
              <p className="mb-3 text-sm text-slate-600">Jautājumi par cilvēkiem spēles neaiztur: tos var atbildēt tagad vai vēlāk.</p>
              <Questions key={step} sourceId={sourceId} step={5} finishHref={`${here}?pabeigts=1`} />
            </>
          )}
          {finished && <Finished state={state} entryId={connection.entryId} peopleLeft={peopleLeft} />}
        </>
      )}
    </div>
  );
}

async function Questions({ sourceId, step, finishHref }: { sourceId: number; step: 2 | 3 | 5; finishHref?: string }) {
  const { cards, options } = await loadQuestionBoard([sourceId]);
  return (
    <section aria-label="Jautājumi">
      <ProposalsBoard cards={cards.filter((card) => stepOfKind(card.kind) === step)} options={options} batch inSteps finishHref={finishHref} empty="Šajā solī jautājumu vairs nav." />
    </section>
  );
}

function NotCreated({ state }: { state: ConnectionWizard }) {
  if (state.noTeam) return <p className="mb-2 font-semibold text-amber-700">Mūsu komanda nav norādīta: no šī avota netiks izveidota neviena spēle.</p>;
  if (state.notCreated === 0) return null;
  return <p className="mb-2 font-semibold text-amber-700">Noraidīto atbilžu dēļ netiks izveidotas: {gamesText(state.notCreated)}.</p>;
}

function CreateGames({ state, button }: { state: ConnectionWizard; button: React.ReactNode }) {
  const games = state.waiting?.games ?? 0;
  return (
    <section className={BOX}>
      <p className="mb-2 text-lg font-extrabold text-club-navy">
        {games > 0 ? `${isOne(games) ? "Tiks izveidota" : "Tiks izveidotas"} ${gamesText(games)}.` : "Spēļu skaits būs zināms pēc ielādes."}
      </p>
      {games > 0 && state.waiting?.more && <p className="mb-2">Būs arī spēles, kuru skaits iepriekš nav zināms.</p>}
      <NotCreated state={state} />
      {button}
    </section>
  );
}

function Finished({ state, entryId, peopleLeft }: { state: ConnectionWizard; entryId: number; peopleLeft: number }) {
  return (
    <section aria-label="Pieslēgšana pabeigta" className={BOX}>
      <p className="mb-2 text-lg font-extrabold text-club-navy">Pieslēgšana pabeigta.</p>
      <ul className="mb-3 list-disc pl-5">
        <li>Spēles no šī avota: {state.games}</li>
        <li>Atbildēti jautājumi: pretinieki {state.counts[2].answered}, vietas {state.counts[3].answered}, cilvēki {state.counts[5].answered}</li>
        {peopleLeft > 0 && <li>Neatbildēti jautājumi par cilvēkiem: {peopleLeft}</li>}
      </ul>
      <NotCreated state={state} />
      {(peopleLeft > 0 || state.otherQuestions > 0) && (
        <p className="mb-3">
          {state.otherQuestions > 0 && `Ir arī citi jautājumi par šo avotu: ${state.otherQuestions}. `}
          Tie gaida <TextLink href="/admin/ielade/parbaude" className="font-semibold text-club-red">jautājumu lapā</TextLink>.
        </p>
      )}
      <p className="flex flex-wrap gap-3">
        <AdminLink href="/admin/speles" className={PRIMARY_LINK}>Spēles</AdminLink>
        <AdminLink href={`/admin/cempionati/pieteikums/${entryId}?tab=avoti`} className={QUIET_LINK}>Pieslēgums</AdminLink>
      </p>
    </section>
  );
}
