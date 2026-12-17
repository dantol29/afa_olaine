// The words the statistics pages and their files share.
import type { PlayerGame } from "@/lib/rules/season-stats";

export function partText({ role, onMinute, offMinute, sentOff }: PlayerGame): string {
  const off = offMinute === null ? "" : `, ${sentOff ? "noraidīts" : "nomainīts"} ${offMinute}’`;
  if (role === "starter") return `No sākuma${off}`;
  if (role === "substitute") return `Uz maiņu${onMinute === null ? "" : ` ${onMinute}’`}${off}`;
  if (role === "bench") return "Rezervē";
  if (role === "reserve") return "Sākumā rezervē";
  return role === "listed" ? "Protokolā" : "Nav sastāvā";
}

/** Win, draw or loss for us, as its letter and word. */
export function outcomeLetter(margin: number): readonly [string, string] {
  return margin > 0 ? ["U", "Uzvara"] : margin < 0 ? ["Z", "Zaudējums"] : ["N", "Neizšķirts"];
}
