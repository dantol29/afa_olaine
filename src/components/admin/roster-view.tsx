import type { ReactNode } from "react";

import { DisabledReason } from "@/components/admin/disabled-reason";
import { PersonPhoto } from "@/components/admin/person-photo";
import { PREVIEW_SECONDARY_BUTTON_CLASS } from "@/components/admin/preview/roster-preview";
import { TextLink } from "@/components/admin/text-link";

// A roster as it is read, before «Labot»: a team's and an entry's. Nothing here changes anything; the editor takes its
// place with «Labot» and gives it back with «Atcelt» (the button below) or after a save.

export type RosterViewRow = {
  id: number;
  playerId: number;
  name: string;
  /** Under the name: the birthdate and what else is said of the player. */
  details: ReactNode;
  number: number | null;
  position: string | null;
  /** Left out on a roster without photos. */
  photoUrl?: string | null;
  /** A player who left, or one the site does not show. */
  isDimmed?: boolean;
};

export function RosterModeButton({ label, onClick, disabled, blocked }: {
  label: "Labot" | "Atcelt";
  onClick: () => void;
  disabled?: boolean;
  /** Why it may not be pressed now, said beside it. */
  blocked?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-3">
      <DisabledReason text={blocked} />
      <button type="button" onClick={onClick} disabled={disabled || Boolean(blocked)} className={PREVIEW_SECONDARY_BUTTON_CLASS}>{label}</button>
    </div>
  );
}

export function RosterView({ rows, withPhotos = false, help, empty, onEdit }: {
  rows: RosterViewRow[];
  withPhotos?: boolean;
  /** The «?» of the table. */
  help: ReactNode;
  /** What an empty roster says. */
  empty: string;
  onEdit: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <RosterModeButton label="Labot" onClick={onEdit} />
      {rows.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">{empty}</p>
      ) : (
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              {withPhotos && <th className="w-12 py-2 pr-2 pl-3"><span className="sr-only">Foto</span></th>}
              <th className="w-12 py-2 pr-2 pl-3 font-semibold">Nr.</th>
              <th className="p-2 font-semibold"><span className="whitespace-nowrap">Spēlētājs {help}</span></th>
              <th className="p-2 font-semibold">Pozīcija</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={`border-b border-slate-100 align-top last:border-0 ${row.isDimmed ? "opacity-60" : ""}`}>
                {withPhotos && <td className="w-12 py-2 pr-2 pl-3"><PersonPhoto src={row.photoUrl ?? null} name={row.name} size="low" /></td>}
                <td className="py-2 pr-2 pl-3 tabular-nums text-club-navy">{row.number ?? "—"}</td>
                <td className="min-w-0 p-2 break-words">
                  <TextLink href={`/admin/speletaji/${row.playerId}`} className="font-semibold text-club-navy">{row.name}</TextLink>
                  <span className="block text-xs text-slate-400">{row.details}</span>
                </td>
                <td className="p-2 text-club-navy">{row.position ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
