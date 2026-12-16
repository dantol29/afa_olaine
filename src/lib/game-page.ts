import { compareProtocolOrder } from "@/lib/admin-protocol-order";
import { foldForSearch } from "@/lib/admin-suggestions";
import { hasPeople, type OpponentPlayer, type OpponentProtocolData } from "@/lib/opponent-protocol";
import { PLAYER_GOAL_KINDS } from "@/lib/rules/player-stats";

// What the page of one game shows, worked out from the stored protocol lines. The page follows the order and the
// meaning the admin's protocol screen gives them: lines by their `sequence`, a goal counts for the side it is written on
// (an own goal too: it is recorded on the side that gets the goal), a substitution names the player who comes on and,
// as the second person, the one who goes off.

type Side = "home" | "away";

export type GameLine = {
  id: number;
  sequence: number | null;
  kind: string;
  side: Side;
  playerId: number | null;
  /** The first person: our player's name, or the name typed for an opponent's; empty when the source gave none. */
  who: string | null;
  secondPlayerId: number | null;
  second: string | null;
  minute: number | null;
  addedMinutes: number | null;
};

export type GameFlowLine = GameLine & {
  /** The score after this goal, «2:1», counted from the lines; null for a line that is not a goal. */
  score: string | null;
};

const SCORING_KINDS: ReadonlySet<string> = new Set([...PLAYER_GOAL_KINDS, "own_goal"]);

export const EVENT_TITLES: Record<string, string> = {
  goal: "Vārti!",
  penalty_goal: "Vārti no 11 m soda sitiena!",
  penalty_goal_10m: "Vārti no 10 m soda sitiena!",
  own_goal: "Vārti savos vārtos!",
  missed_penalty: "Nerealizēts soda sitiens!",
  yellow: "Dzeltenā kartīte",
  second_yellow: "Otrā dzeltenā kartīte",
  red: "Sarkanā kartīte",
  substitution: "Spēlētāja maiņa",
};

/** The lines in the admin's order, each goal with the score it made. The protocol may hold fewer or more goals than
 *  the final score says; the page shows the lines as they are, as the federation's page does. */
export function gameFlow(lines: readonly GameLine[]): GameFlowLine[] {
  let home = 0;
  let away = 0;
  return [...lines].sort(compareProtocolOrder).map((line) => {
    if (!SCORING_KINDS.has(line.kind)) return { ...line, score: null };
    if (line.side === "home") home += 1;
    else away += 1;
    return { ...line, score: `${home}:${away}` };
  });
}

/** «45'», «90+3'»; a line without a minute shows a dash. */
export function minuteLabel(minute: number | null, addedMinutes: number | null): string {
  if (minute === null) return "—";
  return addedMinutes ? `${minute}+${addedMinutes}'` : `${minute}'`;
}

export type PlayerMarkKind = "goal" | "own_goal" | "missed_penalty" | "yellow" | "second_yellow" | "red" | "on" | "off";
export type PlayerMark = { kind: PlayerMarkKind; label: string };

function marksOf(flow: readonly GameFlowLine[], isFirst: (line: GameFlowLine) => boolean, isSecond: (line: GameFlowLine) => boolean): PlayerMark[] {
  const marks: PlayerMark[] = [];
  for (const line of flow) {
    const label = minuteLabel(line.minute, line.addedMinutes);
    if (isFirst(line)) {
      if (PLAYER_GOAL_KINDS.has(line.kind as never)) marks.push({ kind: "goal", label });
      else if (line.kind === "substitution") marks.push({ kind: "on", label });
      else if (line.kind in EVENT_TITLES) marks.push({ kind: line.kind as PlayerMarkKind, label });
    }
    if (line.kind === "substitution" && isSecond(line)) marks.push({ kind: "off", label });
  }
  return marks;
}

/** What a player's line of the protocol shows beside the name: goals, cards, a missed penalty, coming on or going
 *  off, each with its minute, in the order of the game. A player of ours is matched by their record. */
export const playerMarks = (playerId: number, flow: readonly GameFlowLine[]) =>
  marksOf(flow, (line) => line.playerId === playerId, (line) => line.secondPlayerId === playerId);

const otherSide = (side: Side): Side => (side === "home" ? "away" : "home");

/** An opponent's player has no record: matched by name among the lines of their side (an own goal is written on the
 *  side that gets it). */
export function opponentMarks(name: string, side: Side, flow: readonly GameFlowLine[]): PlayerMark[] {
  const wanted = foldForSearch(name);
  const is = (who: string | null) => who !== null && foldForSearch(who) === wanted;
  return marksOf(
    flow,
    (line) => line.playerId === null && line.side === (line.kind === "own_goal" ? otherSide(side) : side) && is(line.who),
    (line) => line.secondPlayerId === null && line.side === side && is(line.second),
  );
}

/** Names two or more players of one team share: their marks would be a guess, so none of them gets any. */
export function sharedNames(players: readonly Pick<OpponentPlayer, "name">[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { name } of players) {
    const key = foldForSearch(name);
    if (seen.has(key)) shared.add(key);
    seen.add(key);
  }
  return shared;
}

/** The marks of one line of a side's protocol: ours by record, the opponent's by name unless the name is shared. */
export function lineupMarks(players: readonly LineupPlayer[], side: Side, flow: readonly GameFlowLine[]) {
  const shared = sharedNames(players.filter((player) => player.playerId === null));
  return (player: LineupPlayer): PlayerMark[] => {
    if (player.playerId !== null) return playerMarks(player.playerId, flow);
    return shared.has(foldForSearch(player.name)) ? [] : opponentMarks(player.name, side, flow);
  };
}

/** The names the game's lines give the opponent on `side`. */
export function opponentEventNames(side: Side, lines: readonly GameLine[]): ReadonlySet<string> {
  return new Set(lines.flatMap((line) => [
    line.playerId === null && line.side === (line.kind === "own_goal" ? otherSide(side) : side) ? line.who : null,
    line.secondPlayerId === null && line.side === side && line.kind !== "own_goal" ? line.second : null,
  ]).flatMap((name) => (name === null ? [] : [foldForSearch(name)])));
}

/** Of the copies the sources gave, the one that names the most people of the game's lines; then one with people; then
 *  the first source. */
export function pickOpponentProtocol(
  copies: readonly { sourceId: number; data: OpponentProtocolData }[], side: Side, lines: readonly GameLine[],
): OpponentProtocolData | null {
  const names = opponentEventNames(side, lines);
  const found = (data: OpponentProtocolData) => data.players.filter((player) => names.has(foldForSearch(player.name))).length;
  return [...copies].sort((a, b) => found(b.data) - found(a.data) || Number(hasPeople(b.data)) - Number(hasPeople(a.data)) || a.sourceId - b.sourceId)[0]?.data ?? null;
}

/** `playerId` null: an opponent's player, who has no record here. */
export type LineupPlayer = { playerId: number | null; number: number | null; name: string; isGoalkeeper: boolean; isCaptain: boolean; isStarter: boolean | null };

/** Starters first, then the reserves; a source that did not split them gives one list. */
export function splitLineup(players: readonly LineupPlayer[]): { starters: LineupPlayer[]; reserves: LineupPlayer[] } {
  const byNumber = (a: LineupPlayer, b: LineupPlayer) =>
    (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name, "lv");
  const splitBySource = players.some((player) => player.isStarter !== null);
  const starters = players.filter((player) => !splitBySource || player.isStarter === true || player.isStarter === null).sort(byNumber);
  const reserves = splitBySource ? players.filter((player) => player.isStarter === false).sort(byNumber) : [];
  return { starters, reserves };
}

const isHeadCoach = (role: string | null) => /galven(ais|ā) trener/i.test(role ?? "");

/** The heading over a side's staff: «Galvenais treneris» only for one person who is that; one person with another role
 *  is named by it, and one without a role is «Treneris». */
export function staffHeading(rows: readonly { role: string | null }[]): string {
  if (rows.length !== 1) return "Treneri";
  return isHeadCoach(rows[0].role) ? "Galvenais treneris" : rows[0].role || "Treneris";
}

/** A source writes «-» where it has no name (LFF, a team without a named coach). */
export const isNamed = (name: string) => !/^[\s\-–—]*$/.test(name);

/** The head coach comes first, the others in the order they were entered. */
export function orderStaff<T extends { role: string | null }>(rows: readonly T[]): T[] {
  return [...rows.filter((row) => isHeadCoach(row.role)), ...rows.filter((row) => !isHeadCoach(row.role))];
}
