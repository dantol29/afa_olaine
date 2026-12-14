"use client";

import { useState } from "react";

import { BULK_BLOCKED_TEXT } from "@/components/admin/collected-editor";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { PREVIEW_SECONDARY_BUTTON_CLASS, RosterPreview, savedMessage } from "@/components/admin/preview/roster-preview";
import { announceSaved } from "@/components/admin/saved-notice";
import { HelpTip } from "@/components/admin/help-tip";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";

import { previewRosterImport, saveRosterImport } from "../actions";

// "Importēt sarakstu" on Komandas → Sastāvs: paste a list for this team and season, then the shared preview
// (components/admin/preview/roster-preview.tsx) checks it and saves once every row is answered.

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const TEXT_ROWS = 8;

export function RosterImport({ teamId, seasonId, isBlocked, open, setOpen }: {
  teamId: number;
  seasonId: number;
  isBlocked: boolean;
  /** Held by the editor: while open, its «Atcelt» waits, or the typed list would be lost. */
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const [text, setText] = useState("");
  const [surnameFirst, setSurnameFirst] = useState(false);
  const blockedReason = isBlocked ? BULK_BLOCKED_TEXT : null;

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1">
          <button type="button" onClick={() => setOpen(true)} disabled={isBlocked} className={PREVIEW_SECONDARY_BUTTON_CLASS}>Importēt sarakstu</button>
          <HelpTip topic="teamRoster.import" label="Importēt sarakstu" />
        </span>
        <DisabledReason text={blockedReason} />
      </div>
    );
  }

  return (
    <section aria-labelledby="roster-import-title" className="rounded-xl bg-white p-4 shadow-sm">
      <div className="flex items-center gap-1">
        <h2 id="roster-import-title" className="text-sm font-bold text-club-navy">Importēt sarakstu</h2>
        <HelpTip topic="teamRoster.import" label="Importēt sarakstu" />
      </div>
      <p className="mt-1 text-xs text-slate-400">
        Katrā rindā viens spēlētājs: vārds, uzvārds, dzimšanas datums (DD.MM.GGGG.), numurs („Nr 7”) un pozīcija — kas zināms.
        Mainās tikai šīs komandas sastāvs šajā sezonā; atrasto spēlētāju kartītes netiek mainītas.
      </p>
      <label className="mt-3 flex items-center gap-2 text-sm text-club-navy">
        <input type="checkbox" checked={surnameFirst} onChange={(event) => setSurnameFirst(event.target.checked)} />
        Uzvārds pirmais (samainīt vārdu un uzvārdu)
      </label>
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={TEXT_ROWS}
        aria-label="Saraksts"
        className={`mt-3 font-mono ${FIELD_CLASS}`}
      />
      <RosterPreview
        inputKey={`${surnameFirst}|${text}`}
        canCheck={text.trim() !== ""}
        check={() => previewRosterImport(teamId, seasonId, text, surnameFirst)}
        save={(answers, versions) => saveRosterImport(teamId, seasonId, { text, surnameFirst, answers, versions })}
        onSaved={(counts) => {
          announceSaved(savedMessage(counts));
          setText("");
          setSurnameFirst(false);
          setOpen(false);
        }}
        onCancel={() => setOpen(false)}
        siteEffects={[TABLE_EFFECTS.teamRoster]}
        blockedReason={blockedReason}
      />
    </section>
  );
}
