// The columns of the statistics files. The rows are the ones on the screen, in the same order.
import type { CsvColumn } from "@/lib/csv";
import { scoreMargin, type DataCoverage, type PlayerFigures, type PlayerGame, type SeasonPlayer } from "@/lib/rules/season-stats";
import { outcomeLetter, partText } from "@/lib/season-stats-text";

export const SEASON_COLUMNS: readonly CsvColumn<SeasonPlayer & { name: string; birthYear: string }>[] = [
  { header: "Spēlētājs", value: (row) => row.name },
  { header: "Dzimšanas gads", value: (row) => row.birthYear },
  { header: "Spēles", value: (row) => row.games },
  { header: "No sākuma", value: (row) => row.starts },
  { header: "Uz maiņu", value: (row) => row.fromBench },
  { header: "Spēles ar zināmu sastāvu", value: (row) => row.splitGames },
  { header: "Minūtes", value: (row) => row.minutes },
  { header: "Spēles ar zināmām minūtēm", value: (row) => row.minuteGames },
  { header: "Vārti", value: (row) => row.goals },
  { header: "Dzeltenās", value: (row) => row.yellow },
  { header: "Sarkanās", value: (row) => row.red },
];

export type ExportedGame = PlayerGame & { date: string; opponent: string; atHome: boolean; score: string | null };

/** Ours first: a written «2:1» is read by a spreadsheet as a time of day. */
const goalsOf = ({ score, atHome }: ExportedGame, ours: boolean): number | null => {
  if (score === null) return null;
  const [home, away] = score.split(":").map(Number);
  return atHome === ours ? home : away;
};

export const PLAYER_GAME_COLUMNS: readonly CsvColumn<ExportedGame>[] = [
  { header: "Datums", value: (row) => row.date },
  { header: "Pretinieks", value: (row) => row.opponent },
  { header: "Vieta", value: (row) => (row.atHome ? "mājās" : "izbraukumā") },
  { header: "Mūsu vārti", value: (row) => goalsOf(row, true) },
  { header: "Pretinieka vārti", value: (row) => goalsOf(row, false) },
  { header: "Rezultāts", value: (row) => { const margin = scoreMargin(row); return margin === null ? null : outcomeLetter(margin)[0]; } },
  { header: "Dalība", value: partText },
  { header: "Minūtes", value: (row) => row.minutes },
  { header: "Vārti", value: (row) => row.goals },
  { header: "Dzeltenās", value: (row) => row.yellow },
  { header: "Sarkanās", value: (row) => row.red },
];

export const COVERAGE_COLUMNS: readonly CsvColumn<DataCoverage & { entry: string; championship: string; season: string; sport: string }>[] = [
  { header: "Sporta veids", value: (row) => row.sport },
  { header: "Sezona", value: (row) => row.season },
  { header: "Čempionāts", value: (row) => row.championship },
  { header: "Pieteikums", value: (row) => row.entry },
  { header: "Spēles", value: (row) => row.games },
  { header: "Ar sastāvu", value: (row) => row.lineup },
  { header: "Ar sākumsastāvu", value: (row) => row.starters },
  { header: "Ar maiņām", value: (row) => row.substitutions },
  { header: "Ar piespēlēm", value: (row) => row.assists },
  { header: "Ar mūsu vārtiem", value: (row) => row.scoringGames },
];

export const HISTORY_COLUMNS: readonly CsvColumn<PlayerFigures & {
  sport: string; season: string; championship: string; entry: string; isFriendly: boolean;
}>[] = [
  { header: "Sporta veids", value: (row) => row.sport },
  { header: "Sezona", value: (row) => row.season },
  { header: "Čempionāts", value: (row) => row.championship },
  { header: "Pieteikums", value: (row) => row.entry },
  { header: "Pārbaudes", value: (row) => (row.isFriendly ? "jā" : "nē") },
  { header: "Spēles", value: (row) => row.games },
  { header: "No sākuma", value: (row) => row.starts },
  { header: "Spēles ar zināmu sastāvu", value: (row) => row.splitGames },
  { header: "Minūtes", value: (row) => row.minutes },
  { header: "Spēles ar zināmām minūtēm", value: (row) => row.minuteGames },
  { header: "Vārti", value: (row) => row.goals },
  { header: "Dzeltenās", value: (row) => row.yellow },
  { header: "Sarkanās", value: (row) => row.red },
];
