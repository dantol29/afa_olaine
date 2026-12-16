import { AppLink as Link } from "@/components/app-link";
import { ArrowRight, CircleSlash } from "lucide-react";

import { BallIcon } from "@/components/ball-icon";
import type { GameFlowLine, LineupPlayer, PlayerMark, PlayerMarkKind } from "@/lib/game-page";
import { EVENT_TITLES, minuteLabel } from "@/lib/game-page";

// The small parts of a game's page (spēles gaita, spēles protokols): a card as the card itself, a line of the game's
// course, a player's line of the protocol with what he did. The card keeps the federation's proportion, 2:3, and has
// square corners.

const NO_PLAYER = "Spēlētājs nav norādīts";

/** A yellow or red card as a small rectangle in its colour. */
export function CardChip({ kind }: { kind: "yellow" | "red" }) {
  return <span aria-hidden="true" className={`h-6 w-4 shrink-0 ${kind === "yellow" ? "bg-warning" : "bg-danger-solid"}`} />;
}

const MARK_LABELS: Record<PlayerMarkKind, string> = {
  goal: "vārti", own_goal: "vārti savos vārtos", missed_penalty: "nerealizēts soda sitiens", yellow: "dzeltenā kartīte",
  second_yellow: "otrā dzeltenā kartīte", red: "sarkanā kartīte", on: "nāk laukumā", off: "nomainīts",
};

function MarkSymbol({ kind }: { kind: PlayerMarkKind }) {
  if (kind === "yellow") return <CardChip kind="yellow" />;
  if (kind === "second_yellow" || kind === "red") return <CardChip kind="red" />;
  if (kind === "missed_penalty") return <CircleSlash className="size-4 text-fg-muted" aria-hidden="true" />;
  if (kind === "on") return <ArrowRight className="size-4 text-success" aria-hidden="true" />;
  if (kind === "off") return <ArrowRight className="size-4 text-danger" aria-hidden="true" />;
  return <BallIcon own={kind === "own_goal"} />;
}

/** A person's name; one of ours with an open profile leads to it. Looks as plain text until pointed at. */
export function PersonName({ name, href }: { name: string; href?: string }) {
  if (!href) return name;
  return <Link href={href} className="transition-colors hover:text-brand focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand">{name}</Link>;
}

/** One line of «Spēles gaita»: the minute, what happened and to whom, and the score after a goal. */
export function GameFlowRow({ line, teamLabel, whoHref, secondHref }: { line: GameFlowLine; teamLabel: string; whoHref?: string; secondHref?: string }) {
  const who = <PersonName name={line.who ?? NO_PLAYER} href={whoHref} />;
  const isSubstitution = line.kind === "substitution";
  const isGoal = line.score !== null;
  const card = line.kind === "yellow" ? "yellow" : line.kind === "red" || line.kind === "second_yellow" ? "red" : null;
  return (
    <li className="flex items-center gap-4 bg-field px-4 py-4 sm:px-6">
      <span className="w-14 shrink-0 font-heading text-display-24 font-semibold tabular-nums text-fg-muted">{minuteLabel(line.minute, line.addedMinutes)}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 font-heading text-display-14 font-semibold uppercase tracking-wide text-fg-muted">
          {EVENT_TITLES[line.kind] ?? line.kind}
          {card && <CardChip kind={card} />}
        </span>
        {isSubstitution ? (
          <span className="block font-semibold">
            {who} <ArrowRight className="inline size-4 text-success" aria-label="nāk laukumā" />{" "}
            <span className="text-fg-muted"><PersonName name={line.second ?? NO_PLAYER} href={secondHref} /></span>
          </span>
        ) : (
          <span className="block font-semibold">{who}</span>
        )}
        {isGoal && line.kind !== "own_goal" && line.second && <span className="block text-display-14 text-fg-muted">Piespēle: <PersonName name={line.second} href={secondHref} /></span>}
      </span>
      {line.score && <span className="font-heading text-display-30 font-semibold tabular-nums text-brand">{line.score}</span>}
      <span className="min-w-10 max-w-24 text-right text-display-14 uppercase text-fg-muted">{teamLabel}</span>
    </li>
  );
}

/** A player's line of «Spēles protokols»: number, name with (G) and (C), and his marks with minutes. Marks that do not
 *  fit on the name's line go on to more lines, right-aligned like the first; the name keeps its width. */
export function ProtocolPlayerRow({ player, marks, href }: { player: LineupPlayer; marks: PlayerMark[]; href?: string }) {
  const roles = [player.isGoalkeeper ? "G" : null, player.isCaptain ? "C" : null].filter(Boolean).join(", ");
  return (
    <li className="flex items-start gap-3 border-b border-line py-3 last:border-0">
      <span className="w-8 shrink-0 font-heading text-display-20 font-semibold leading-6 tabular-nums text-brand">{player.number ?? ""}</span>
      <span className="flex min-w-0 flex-1 items-start justify-between gap-3">
        <span className="font-semibold">
          <PersonName name={player.name} href={href} />
          {roles && <span className="ml-2 text-display-14 text-fg-muted">({roles})</span>}
        </span>
        {marks.length > 0 && (
          <span className="flex flex-1 flex-wrap items-center justify-end gap-3">
            {marks.map((mark, index) => (
              <span key={index} className="flex h-6 items-center gap-1 text-display-14 tabular-nums text-fg-muted" title={MARK_LABELS[mark.kind]}>
                <MarkSymbol kind={mark.kind} />
                {mark.label}
              </span>
            ))}
          </span>
        )}
      </span>
    </li>
  );
}
