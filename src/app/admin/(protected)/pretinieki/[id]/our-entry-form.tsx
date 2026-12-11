"use client";

import { type FormEvent, useState, useTransition } from "react";

import { CountLabel } from "@/components/admin/count-label";
import { useAdminForm } from "@/components/admin/admin-form";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useConfirmStep } from "@/components/admin/confirmed-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { type TeamCheckOption, TeamChecks, useTeamChecks } from "@/components/admin/team-checks";
import { HelpTip } from "@/components/admin/help-tip";
import { Busy } from "@/components/admin/spinner";
import { ENTRY_WITHOUT_TEAM_WARNING } from "@/lib/admin-entry-texts";
import { formatFullDate } from "@/lib/date-display";
import type { OurEntryChampionship } from "@/lib/admin-our-entry-data";

import type { OurEntryPlan, OurEntryProtocol } from "../our-entry-writes";

// "Tā ir mūsu komanda": the opponent is really one of our entries. Pick the championship (those where the opponent has
// games first, «Rādīt visus» for all of the sport) and in it an existing entry or a new one → "Pārbaudīt" shows what
// changes → "Saglabāt" does it. The plan's version goes with the save, so the server refuses when anything changed
// since the admin looked.

type FormState = { error?: string; message?: string } | undefined;
type Target = { championshipId: string; entryId: string; name: string; teamIds: string[] };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const NEW_ENTRY = "new";

const PROTOCOL_TEXTS: Readonly<Record<OurEntryProtocol, string>> = {
  reread: "tiks nolasīta vēlreiz",
  manual: "protokols labots manuāli — tikai ieteikums",
  text: "protokols paliek tekstā (spēlei nav avota)",
  later: "protokolu nolasīs kā parasti",
};

const sameTarget = (a: Target, b: Target) => a.championshipId === b.championshipId && a.entryId === b.entryId && a.name === b.name
  && a.teamIds.join(",") === b.teamIds.join(",");

export function OurEntryForm({
  opponentName, sportId, teams, championships, initialChampionshipId, initialEntryId, plan, save,
}: {
  opponentName: string;
  /** The opponent's sport, which is that of every championship offered. */
  sportId: number;
  teams: TeamCheckOption[];
  championships: OurEntryChampionship[];
  initialChampionshipId: number | null;
  initialEntryId: number | null;
  /** Bound to this opponent. */
  plan: (input: Target) => Promise<{ ok: OurEntryPlan } | { error: string }>;
  /** Bound to this opponent. */
  save: (prevState: FormState, formData: FormData) => Promise<FormState>;
}) {
  const initial = championships.find((championship) => championship.id === initialChampionshipId);
  const anyWithGames = championships.some((championship) => championship.withGames);
  const [showAll, setShowAll] = useState(!anyWithGames || (initial !== undefined && !initial.withGames));
  const [championshipId, setChampionshipId] = useState(initial ? String(initial.id) : "");
  const [entryChoice, setEntryChoice] = useState(initial && initialEntryId !== null && initial.entries.some((entry) => entry.id === initialEntryId) ? String(initialEntryId) : "");
  const [newName, setNewName] = useState(opponentName);
  const { checked: newTeams, toggle: toggleTeam } = useTeamChecks([]);
  const [shown, setShown] = useState<{ target: Target; plan: OurEntryPlan } | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [checking, startCheck] = useTransition();
  // The save's answer, cleared by a fresh "Pārbaudīt". After a save that keeps the opponent the plan is spent: the
  // admin checks again before another save.
  const [saveResult, setSaveResult] = useState<FormState>(undefined);
  const { state, send, pending: saving } = useAdminForm(async (prevState: FormState, formData: FormData) => {
    const result = await save(prevState, formData);
    setSaveResult(result);
    if (result?.message) setShown(null);
    return result;
  });
  const step = useConfirmStep<{ form: HTMLFormElement; plan: OurEntryPlan }>(saving, state?.error);

  const offered = championships.filter((championship) => showAll || championship.withGames);
  const championship = championships.find((candidate) => String(candidate.id) === championshipId);
  const isNew = entryChoice === NEW_ENTRY;
  const target: Target = {
    championshipId, entryId: isNew ? "" : entryChoice, name: isNew ? newName : "",
    teamIds: isNew ? [...newTeams].sort((a, b) => a - b).map(String) : [],
  };
  const current = shown && sameTarget(shown.target, target) ? shown.plan : null;

  const check = () => startCheck(async () => {
    setPlanError(null);
    setSaveResult(undefined);
    const result = await plan(target);
    if ("error" in result) {
      setPlanError(result.error);
      setShown(null);
      return;
    }
    setShown({ target, plan: result.ok });
  });

  const ask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (current) step.ask({ form: event.currentTarget, plan: current });
  };

  return (
    <section aria-labelledby="our-entry-title" className="max-w-2xl rounded-xl bg-white p-4 shadow-sm">
      <div className="flex items-center gap-1">
        <h2 id="our-entry-title" className="text-sm font-bold text-club-navy">Tā ir mūsu komanda</h2>
        <HelpTip topic="opponent.ourEntry" label="Tā ir mūsu komanda" />
      </div>
      <p className="mt-1 text-xs text-slate-400">
        Ja „{opponentName}” patiesībā ir mūsu pieteikums: izvēlētā čempionāta spēlēs tā vietā būs pieteikums, tas saņems
        pretinieka nosaukumus un avota numurus, un ielāde spēles nolasīs vēlreiz jau ar mūsu pusi. Citu čempionātu spēles netiek mainītas.
      </p>
      <form onSubmit={ask}>
        <label className="mt-3 block text-sm font-semibold text-club-navy">
          Čempionāts
          <select
            name="championshipId"
            value={championshipId}
            onChange={(event) => {
              setChampionshipId(event.target.value);
              setEntryChoice("");
            }}
            className={FIELD_CLASS}
          >
            <option value="">Izvēlies...</option>
            {offered.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>{candidate.seasonName} · {candidate.name}</option>
            ))}
          </select>
        </label>
        <label className="mt-2 flex items-center gap-2 text-xs text-slate-500">
          <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
          Rādīt visus (arī čempionātus, kuros pretiniekam nav spēļu)
        </label>
        {championship && (
          <label className="mt-3 block text-sm font-semibold text-club-navy">
            Pieteikums
            <select value={entryChoice} onChange={(event) => setEntryChoice(event.target.value)} className={FIELD_CLASS}>
              <option value="">Izvēlies...</option>
              {championship.entries.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              <option value={NEW_ENTRY}>+ jauns pieteikums</option>
            </select>
          </label>
        )}
        {isNew && (
          <>
            <label className="mt-3 block text-sm font-semibold text-club-navy">
              Jaunā pieteikuma nosaukums
              <input value={newName} onChange={(event) => setNewName(event.target.value)} className={FIELD_CLASS} />
            </label>
            <TeamChecks teams={teams} checked={newTeams} onToggle={toggleTeam} championshipSportId={sportId} />
          </>
        )}
        <input type="hidden" name="entryId" value={target.entryId} />
        <input type="hidden" name="name" value={target.name} />
        <input type="hidden" name="version" value={current?.version ?? ""} />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={check}
            disabled={!championshipId || !entryChoice || checking}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50"
          >
            {checking ? <Busy>Pārbaudīt</Busy> : "Pārbaudīt"}
          </button>
          <DisabledReason text={(!championshipId || !entryChoice) && "Vispirms izvēlieties čempionātu un pieteikumu"} />
          <button
            type="submit"
            disabled={!current || saving}
            className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
          >
            {saving ? <Busy>Saglabā...</Busy> : "Saglabāt"}
          </button>
          <DisabledReason text={championshipId && entryChoice && !current && "Vispirms nospiediet „Pārbaudīt”"} />
        </div>
      </form>
      {current && <PlanView plan={current} />}
      {(planError ?? saveResult?.error) && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{planError ?? saveResult?.error}</p>}
      <ConfirmDialog
        {...step.dialogState}
        title={`„${opponentName}” ir mūsu pieteikums „${step.asked?.plan.entry.name ?? ""}”?`}
        confirmLabel="Saglabāt"
        irreversible="Atgriezt praktiski nevarēs."
        danger
        onConfirm={() => { if (step.asked) send(step.asked.form); }}
      >
        {step.asked && (
          <>
            <p>Čempionātā „{step.asked.plan.championship.name}” mainīsies spēles: {step.asked.plan.games.length}.</p>
            {step.asked.plan.entry.id === null && <p>Tiks izveidots jauns pieteikums „{step.asked.plan.entry.name}”{teamsText(step.asked.plan)}.</p>}
            {step.asked.plan.entry.id === null && step.asked.plan.teams.length === 0 && (
              <p className="font-semibold text-club-red">Uzmanību: {ENTRY_WITHOUT_TEAM_WARNING}</p>
            )}
            <p>{step.asked.plan.opponentRemoved ? `Pretinieks „${step.asked.plan.opponent.name}” tiks dzēsts.` : `Pretinieks „${step.asked.plan.opponent.name}” paliek: tam ir spēles citos čempionātos.`}</p>
            {step.asked.plan.proposals > 0 && <p>Fona jautājumi par šo pretinieku tiks aizvērti: {step.asked.plan.proposals}.</p>}
          </>
        )}
      </ConfirmDialog>
    </section>
  );
}

const teamsText = (plan: OurEntryPlan) => (plan.teams.length > 0 ? ` (komandas: ${plan.teams.join(", ")})` : "");

function PlanView({ plan }: { plan: OurEntryPlan }) {
  const entryName = plan.entry.name;
  return (
    <div role="status" className="mt-4 space-y-2 text-sm text-club-navy">
      {plan.entry.id === null && <p>Tiks izveidots jauns pieteikums „{entryName}” čempionātā „{plan.championship.name}”{teamsText(plan)}.</p>}
      {plan.games.length === 0 ? <p>Šajā čempionātā pretiniekam spēļu nav.</p> : (
        <div>
          <p className="font-semibold"><CountLabel label="Spēles šajā čempionātā" count={plan.games.length} />:</p>
          <ul className="mt-1 space-y-1">
            {plan.games.map((game) => {
              const after = game.side === "home" ? { home: entryName, away: game.away } : { home: game.home, away: entryName };
              return (
                <li key={game.id} className="text-xs">
                  {formatFullDate(game.date)} {game.startTime}: {game.home} — {game.away} → <span className="font-semibold">{after.home} — {after.away}</span>
                  <span className="text-slate-500"> · {PROTOCOL_TEXTS[game.protocol]}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {plan.otherGames > 0 && <p>Citu čempionātu spēles netiks mainītas: {plan.otherGames}.</p>}
      <p>
        Pieteikums saņems variantus:{" "}
        {plan.aliases.length === 0 ? "nav jaunu" : plan.aliases.map((alias) => (alias.kind === "name" ? `„${alias.value}”` : `${alias.sourceType} ${alias.value}`)).join(", ")}.
      </p>
      <p>
        {plan.opponentRemoved
          ? `Pretinieks „${plan.opponent.name}” tiks dzēsts.`
          : `Pretinieks „${plan.opponent.name}” paliek ar saviem variantiem: tam ir spēles citos čempionātos.`}
      </p>
      {plan.proposals > 0 && <p>Fona jautājumi par šo pretinieku tiks aizvērti: {plan.proposals}.</p>}
      {plan.warnings.map((warning) => <p key={warning} className="rounded-lg bg-club-red/10 px-3 py-2 text-club-red">Uzmanību: {warning}</p>)}
    </div>
  );
}
