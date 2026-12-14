"use client";

import { useMemo, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { TableScroll } from "@/components/admin/table-scroll";
import { NO_ANSWER_TEXT, useConfirmStep } from "@/components/admin/confirmed-action";
import { CountLabel } from "@/components/admin/count-label";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { TextLink } from "@/components/admin/text-link";
import { announceSaved } from "@/components/admin/saved-notice";
import { PREVIEW_BUTTON_CLASS, PREVIEW_SECONDARY_BUTTON_CLASS } from "@/components/admin/preview/roster-preview";
import { HelpTip } from "@/components/admin/help-tip";
import { Busy } from "@/components/admin/spinner";
import { inactiveTeamsNote, seasonChangeWarning } from "@/lib/admin-season-warning";
import { type Choice, NOWHERE, outgrownRows, SAME_TEAM, targetOf, withoutOutgrown } from "@/lib/season-wizard-targets";

import { makeSeasonCurrentAction, previewNewSeason, saveNewSeason } from "../../../actions";
import type { WizardSetup } from "../../../season-wizard-data";
import type { WizardPlan, WizardSaved } from "../../../season-wizard-writes";

// "Jauna sezona" of one sport: 1) the season (a new name or a draft that exists), 2) where each team's players go,
// 3) "Pārbaudīt" shows the plan, 4) "Izveidot sastāvus" saves it once, 5) "Rādīt mājaslapā" switches the
// site. Changing anything after the check hides the plan: the saved plan is always the one that was shown.

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const SELECT_CLASS = "rounded-lg border border-slate-200 px-2 py-1 text-sm text-club-navy outline-none focus:border-club-red";

const NEW_SEASON = "new";
const OUTCOME_LABELS = { create: "izveidos", exists: "jau ir", left: "aizgājis — izlaists" } as const;

function ruleText(choice: Choice): string {
  if (choice === NOWHERE) return "netiks pārnests";
  if (choice === SAME_TEAM) return "numurs, pozīcija un foto tiks pārnesti";
  return "tukšs; vēlāk „ņemt no profila”";
}

export function SeasonWizard({ setup }: { setup: WizardSetup }) {
  const [chosenSeason, setSeasonChoice] = useState(setup.drafts[0] ? String(setup.drafts[0].id) : NEW_SEASON);
  const [seasonName, setSeasonName] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [teamChoice, setTeamChoice] = useState<Record<number, Choice>>({});
  const [rowChoice, setRowChoice] = useState<Record<number, Choice>>({});
  const [plan, setPlan] = useState<WizardPlan | null>(null);
  const [saved, setSaved] = useState<WizardSaved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [madeCurrent, setMadeCurrent] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const saveStep = useConfirmStep<WizardPlan>(pending, error);
  // A draft that disappeared (it was made current) can no longer be chosen: fall back to a new season.
  const seasonChoice = chosenSeason === NEW_SEASON || setup.drafts.some((draft) => String(draft.id) === chosenSeason) ? chosenSeason : NEW_SEASON;

  const sourceTeams = setup.teams.filter((team) => team.isActive);

  // The same age rule as the Sākums hint, for the season being filled.
  const targetSeasonName = seasonChoice === NEW_SEASON ? seasonName : setup.drafts.find((draft) => String(draft.id) === seasonChoice)?.name ?? "";
  const hasSeasonYear = /\d{4}/.test(targetSeasonName);
  const choices = { teams: setup.teams, rows: setup.rows, teamChoice, rowChoice, seasonName: targetSeasonName };
  const outgrown = outgrownRows(choices);

  const input = useMemo(() => ({
    sportId: setup.sportId,
    season: seasonChoice === NEW_SEASON ? { kind: "new" as const, name: seasonName } : { kind: "draft" as const, seasonId: Number(seasonChoice) },
    moves: setup.rows.map((row) => ({
      rowId: row.rowId,
      targetTeamId: targetOf(rowChoice[row.rowId] ?? teamChoice[row.teamId] ?? SAME_TEAM, row.teamId),
    })),
  }), [setup, seasonChoice, seasonName, teamChoice, rowChoice]);

  const changed = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setPlan(null);
    setSaved(null);
    setError(null);
  };

  const check = () => start(async () => {
    setError(null);
    setSaved(null);
    const result = await previewNewSeason(input);
    if ("error" in result) {
      setPlan(null);
      setError(result.error);
      return;
    }
    setPlan(result.ok);
  });

  const save = (confirmed: WizardPlan) => start(async () => {
    try {
      const result = await saveNewSeason({ input, version: confirmed.version });
      setPlan(null);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setSaved(result.ok);
      announceSaved();
    } catch {
      setPlan(null);
      setError(NO_ANSWER_TEXT);
    }
  });

  // A team that "Rādīt visus" hid stays in the list while it is chosen, so a select never shows another team than the state holds.
  const teamOptions = (fromTeamId: number, withDefault: boolean, selected: Choice) => (
    <>
      {withDefault && <option value="">kā komandai</option>}
      <option value={SAME_TEAM}>tā pati komanda</option>
      {setup.teams.filter((team) => team.id !== fromTeamId && (team.isActive || showAll || String(team.id) === selected)).map((team) => <option key={team.id} value={String(team.id)}>{team.name}</option>)}
      <option value={NOWHERE}>nekur</option>
    </>
  );

  return (
    <div className="max-w-4xl">
      <TextLink href="/admin/sezonas" className="text-sm font-semibold text-slate-500">← Sezonas</TextLink>
      <h1 className="mt-2 text-2xl font-extrabold text-club-navy">Jauna sezona: {setup.sportName}</h1>
      <p className="mt-1 text-sm text-slate-500">
        Sastāvi tiek pārnesti no mājaslapas sezonas ({setup.currentSeasonName ?? "nav izvēlēta"}); tās rindas netiek mainītas.
        Sezona mājaslapā nemainās, kamēr nenospiežat „Rādīt mājaslapā”.
      </p>

      {setup.currentSeasonName === null ? (
        <p role="alert" className="mt-6 rounded-xl bg-white p-4 text-sm font-semibold text-club-red shadow-sm">
          Vispirms izvēlieties mājaslapas sezonu: nav, no kuras pārnest sastāvus.{" "}
          <TextLink href={`/admin/sezonas/veids/${setup.sportId}`}>Sporta veida kartīte</TextLink>
        </p>
      ) : (
        <>
          <section aria-labelledby="wizard-season" className="mt-6 rounded-xl bg-white p-4 shadow-sm">
            <h2 id="wizard-season" className="text-sm font-bold text-club-navy">1. Sezona</h2>
            <label className="mt-3 block text-sm font-semibold text-club-navy">
              Kurā sezonā veidot <span className="whitespace-nowrap">sastāvus <HelpTip topic="wizard.season" label="Kurā sezonā veidot sastāvus" /></span>
              <select value={seasonChoice} onChange={(event) => changed(setSeasonChoice)(event.target.value)} className={FIELD_CLASS}>
                <option value={NEW_SEASON}>Jauna sezona…</option>
                {setup.drafts.map((draft) => <option key={draft.id} value={draft.id}>{draft.name} (melnraksts)</option>)}
              </select>
            </label>
            {seasonChoice === NEW_SEASON && (
              <label className="mt-3 block text-sm font-semibold text-club-navy">
                Jaunās sezonas nosaukums
                <input type="text" value={seasonName} onChange={(event) => changed(setSeasonName)(event.target.value)} placeholder="Piemēram, 2027" className={FIELD_CLASS} />
              </label>
            )}
          </section>

          <section aria-labelledby="wizard-teams" className="mt-6 rounded-xl bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                <h2 id="wizard-teams" className="text-sm font-bold text-club-navy">2. Kurp iet spēlētāji</h2>
                <HelpTip topic="wizard.targets" label="Kurp iet spēlētāji" />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-500">
                <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
                Rādīt visus (arī neaktīvās komandas)
              </label>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Tajā pašā komandā numurs, pozīcija un foto tiek pārnesti; citā komandā rinda sākas tukša. Aizgājušie netiek pārnesti. {inactiveTeamsNote(setup.teams.filter((team) => !team.isActive).map((team) => team.name))}
              {!hasSeasonYear && " Ierakstiet sezonas nosaukumu ar gadu, lai redzētu, kurš izvēlētajā komandā būs par vecu."}
            </p>
            <OutgrownButton count={outgrown.size} disabled={pending} onConfirm={() => changed(setRowChoice)(withoutOutgrown(choices))} />
            {sourceTeams.map((team) => {
              const teamRows = setup.rows.filter((row) => row.teamId === team.id);
              const teamValue = teamChoice[team.id] ?? SAME_TEAM;
              const tooOld = teamRows.filter((row) => outgrown.has(row.rowId)).length;
              return (
                <fieldset key={team.id} className="mt-4 border-t border-slate-100 pt-3">
                  <legend className="sr-only">{team.name}</legend>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-sm font-bold text-club-navy"><CountLabel label={team.name} count={teamRows.length} /></span>
                    {tooOld > 0 && <span className="text-xs font-semibold text-amber-700">par vecu: {tooOld}</span>}
                    <label className="ml-auto flex items-center gap-2 text-xs text-slate-500">
                      Visi uz
                      <select
                        aria-label={`${team.name}: visi uz`}
                        value={teamValue}
                        onChange={(event) => { changed(setTeamChoice)({ ...teamChoice, [team.id]: event.target.value }); }}
                        className={SELECT_CLASS}
                      >
                        {teamOptions(team.id, false, teamValue)}
                      </select>
                    </label>
                  </div>
                  <ul className="mt-2 flex flex-col gap-1">
                    {teamRows.map((row) => {
                      const own = rowChoice[row.rowId] ?? "";
                      const effective = own || teamValue;
                      const minYear = outgrown.get(row.rowId) ?? null;
                      return (
                        <li key={row.rowId} className="flex flex-wrap items-center gap-3 text-sm">
                          <span className="w-56 text-club-navy">{row.playerName} <span className="text-slate-400">{row.birthYear}</span></span>
                          <select
                            aria-label={`${row.playerName}: kurp`}
                            value={own}
                            onChange={(event) => {
                              const next = { ...rowChoice };
                              if (event.target.value) next[row.rowId] = event.target.value;
                              else delete next[row.rowId];
                              changed(setRowChoice)(next);
                            }}
                            className={SELECT_CLASS}
                          >
                            {teamOptions(team.id, true, own)}
                          </select>
                          <span className="text-xs text-slate-400">{ruleText(effective)}</span>
                          {minYear !== null && <span className="text-xs font-semibold text-amber-700">par vecu: no {minYear}. g.</span>}
                        </li>
                      );
                    })}
                    {teamRows.length === 0 && <li className="text-xs text-slate-400">Mājaslapas sezonas sastāvā nav neviena spēlētāja.</li>}
                  </ul>
                </fieldset>
              );
            })}
          </section>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button type="button" onClick={check} disabled={pending} className={PREVIEW_SECONDARY_BUTTON_CLASS}>{pending && !plan ? <Busy>3. Pārbaudīt</Busy> : "3. Pārbaudīt"}</button>
            <button type="button" onClick={() => { if (plan) { setError(null); saveStep.ask(plan); } }} disabled={pending || !plan} className={PREVIEW_BUTTON_CLASS}>
              {pending && plan ? <Busy>Veido...</Busy> : "4. Izveidot sastāvus"}
            </button>
            <DisabledReason text={!plan && !pending && "Vispirms nospiediet „3. Pārbaudīt”"} />
          </div>
        </>
      )}

      {error && <p role="alert" className="mt-3 text-sm font-semibold text-club-red">{error}</p>}

      {plan && (
        <section aria-labelledby="wizard-plan" className="mt-6 rounded-xl bg-white p-4 shadow-sm">
          <h2 id="wizard-plan" className="text-sm font-bold text-club-navy">Plāns: sezona „{plan.season.name}”</h2>
          <p role="status" className="mt-1 text-sm text-club-navy">
            {plan.season.isNew ? "Tiks izveidota jauna sezona (sarakstā augšā). " : "Sezona jau ir. "}
            Izveidos {plan.counts.create}, jau ir {plan.counts.exists}{plan.counts.left > 0 ? `, aizgājuši melnrakstā (izlaisti) ${plan.counts.left}` : ""}
            {plan.skipped > 0 ? `; netiks pārnesti ${plan.skipped}` : ""}.
          </p>
          <TableScroll>
            <table className="mt-3 w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Spēlētājs</th>
                  <th className="py-2 pr-3 font-semibold">No</th>
                  <th className="py-2 pr-3 font-semibold">Uz</th>
                  <th className="py-2 pr-3 font-semibold">Rinda</th>
                  <th className="py-2 pr-3 font-semibold">Pārnes</th>
                  <th className="py-2 font-semibold">Brīdinājums</th>
                </tr>
              </thead>
              <tbody>
                {plan.lines.map((line) => (
                  <tr key={`${line.playerId}:${line.targetTeamId}`} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pr-3 text-club-navy">{line.playerName}</td>
                    <td className="py-2 pr-3 text-slate-500">{line.fromTeamNames.join(", ")}</td>
                    <td className="py-2 pr-3 text-club-navy">{line.targetTeamName}</td>
                    <td className="py-2 pr-3 font-semibold text-club-navy">{OUTCOME_LABELS[line.outcome]}</td>
                    <td className="py-2 text-xs text-slate-500">
                      {line.carried
                        ? [line.carried.number !== null ? `Nr. ${line.carried.number}` : null, line.carried.position, line.carried.photoId !== null ? "foto" : null].filter(Boolean).join(", ") || "nav ko pārnest"
                        : "—"}
                    </td>
                    <td className="py-2 text-xs font-semibold text-club-red">{line.warning ?? ""}</td>
                  </tr>
                ))}
                {plan.lines.length === 0 && (
                  <tr><td colSpan={6} className="py-4 text-center text-slate-400">Neviens spēlētājs netiek pārnests.</td></tr>
                )}
              </tbody>
            </table>
          </TableScroll>
        </section>
      )}

      {saved && (
        <p role="status" className="mt-6 rounded-xl bg-white p-4 text-sm font-semibold text-club-navy shadow-sm">
          Sezona „{saved.seasonName}”: izveidoti {saved.counts.create}, jau bija {saved.counts.exists}, aizgājuši (izlaisti) {saved.counts.left}.
          Mājaslapa vēl rāda iepriekšējo sezonu: zemāk nospiediet „Rādīt mājaslapā”.
        </p>
      )}

      <ConfirmDialog
        {...saveStep.dialogState}
        title={`Izveidot sezonas „${saveStep.asked?.season.name ?? ""}” sastāvus?`}
        confirmLabel="Izveidot"
        // A refused plan is spent: it is checked again before anything is sent.
        blocked={saveStep.dialogState.error}
        onConfirm={() => { if (saveStep.asked) save(saveStep.asked); }}
      >
        {saveStep.asked && (
          <>
            {saveStep.asked.season.isNew && <p>Tiks izveidota jauna sezona.</p>}
            <p>Sastāvu rindas: izveidos {saveStep.asked.counts.create}, jau ir {saveStep.asked.counts.exists}.</p>
            {saveStep.asked.skipped > 0 && <p>Netiks pārnesti: {saveStep.asked.skipped}.</p>}
            <p>Sezona mājaslapā nemainās.</p>
          </>
        )}
      </ConfirmDialog>

      <CurrentSeasonStep sportId={setup.sportId} drafts={setup.drafts} done={madeCurrent} onDone={setMadeCurrent} />
    </div>
  );
}

/** «Nepārnest visus par vecu»: every marked row goes «nekur» at once, after a window; each may still be changed back. */
export function OutgrownButton({ count, disabled, onConfirm }: { count: number; disabled: boolean; onConfirm: () => void }) {
  const step = useConfirmStep<number>(false, null);
  if (count === 0) return null;
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => step.ask(count)} className={`mt-3 ${PREVIEW_SECONDARY_BUTTON_CLASS}`}>
        Nepārnest visus par vecu ({count})
      </button>
      <ConfirmDialog
        {...step.dialogState}
        title="Nepārnest visus, kas ir par vecu?"
        confirmLabel="Nepārnest"
        onConfirm={() => { onConfirm(); step.close(); }}
      >
        {step.asked !== null && <p>Spēlētāji, kuriem tiks izvēlēts „nekur”: {step.asked}. Līdz „Izveidot sastāvus” nekas netiek saglabāts, un izvēli vēl var mainīt.</p>}
      </ConfirmDialog>
    </>
  );
}

function CurrentSeasonStep({ sportId, drafts, done, onDone }: { sportId: number; drafts: WizardSetup["drafts"]; done: string | null; onDone: (name: string | null) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const step = useConfirmStep<WizardSetup["drafts"][number]>(pending, error);
  const makeCurrent = (draft: WizardSetup["drafts"][number]) => start(async () => {
    setError(null);
    try {
      const result = await makeSeasonCurrentAction(sportId, draft.id);
      setError(result?.error ?? null);
      if (!result?.error) announceSaved();
      onDone(result?.error ? null : draft.name);
    } catch {
      setError(NO_ANSWER_TEXT);
    }
  });
  if (drafts.length === 0) return done ? <p role="status" className="mt-6 text-sm font-semibold text-club-navy">Sezona „{done}” ir mājaslapā.</p> : null;

  return (
    <section aria-labelledby="wizard-current" className="mt-6 rounded-xl bg-white p-4 shadow-sm">
      <div className="flex items-center gap-1">
        <h2 id="wizard-current" className="text-sm font-bold text-club-navy">5. Rādīt mājaslapā</h2>
        <HelpTip topic="wizard.makeCurrent" label="Rādīt mājaslapā" />
      </div>
      <p className="mt-1 text-xs text-slate-400">Līdz tam mājaslapa rāda iepriekšējo sezonu.</p>
      {drafts.map((draft) => (
        <div key={draft.id} className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <span className="font-semibold text-club-navy">{draft.name}</span>
          {draft.emptyTeams.length > 0 && <span className="text-xs text-club-red">{draft.emptyTeams.length === 1 ? "1 aktīvajai komandai" : `${draft.emptyTeams.length} aktīvajām komandām`} sastāvs ir tukšs: {draft.emptyTeams.join(", ")}</span>}
          <button type="button" disabled={pending} onClick={() => { setError(null); step.ask(draft); }} className={PREVIEW_SECONDARY_BUTTON_CLASS}>Rādīt mājaslapā</button>
        </div>
      ))}
      {done && <p role="status" className="mt-3 text-sm font-semibold text-club-navy">Sezona „{done}” ir mājaslapā.</p>}
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-club-red">{error}</p>}
      <ConfirmDialog
        {...step.dialogState}
        title={`Rādīt sezonu „${step.asked?.name ?? ""}” mājaslapā?`}
        confirmLabel="Rādīt mājaslapā"
        // The saved current season is never one of the drafts, so choosing a draft is always a change.
        siteEffects={step.asked ? seasonChangeWarning(null, step.asked) ?? [] : []}
        onConfirm={() => { if (step.asked) makeCurrent(step.asked); }}
      />
    </section>
  );
}
