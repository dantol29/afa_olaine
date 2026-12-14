// Why a connection's run ended as an error or partial: the text kept in the history and the constant code of it.
// Pure. The history keeps the readable text (with its detail) cut to 200 characters; the letter compares codes only,
// so a value a source page puts into the text, or a number of entries, does not make a new letter.

import { SEASON_YEAR_WARNING_HEAD } from "@/lib/rules/warnings";

export const MAX_REASON_TEXT = 200;

const SEPARATOR = "; ";
/** Introduces the codes of the parts that did not fit, so a cut text still says every kind. */
const CODES_ONLY = "vēl: ";
const PROTOCOLS = /^protokoli nav nolasīti: \d+ \((.*)\)$/;
const UNREAD = /^\d+ nenolasīti ieraksti \((.*)\)$/;
/** Texts whose tail is a value or a count: the code is the head. */
const HEADS = ["notThisPage season", "notThisPage cid", "par daudz lapu", "atkārtots numurs"];

function partCodes(part: string): string[] {
  // The season-year warning is no reason of the status: it alone never makes a letter, nor changes one.
  if (part.startsWith(SEASON_YEAR_WARNING_HEAD)) return [];
  if (part.startsWith(CODES_ONLY)) return part.slice(CODES_ONLY.length).split(", ");
  const protocols = part.match(PROTOCOLS);
  if (protocols) return protocols[1].split(", ").map((reason) => `protokols ${reason.replace(/: \d+$/, "")}`);
  // The page number of a paged list says where, not what.
  const text = part.replace(/^lapa \d+(?= nav nolasīta)/, "lapa").replace(/^lapa \d+: /, "");
  const unread = text.match(UNREAD);
  if (unread) return unread[1].split(", ").filter((code) => code !== "…").map((code) => `nenolasīts ${code}`);
  if (/^lapas \d+ no \d+$/.test(text)) return ["trūkst lapu"];
  if (/^vēl \d+ lapas bez saitēm$/.test(text)) return ["lapas bez saitēm"];
  if (text.startsWith("lapošana ")) return ["lapošana"];
  return [HEADS.find((head) => text.startsWith(head)) ?? text];
}

/** The codes of a stored text, each once, sorted. */
export function reasonCodes(text: string): string[] {
  return [...new Set(text.split(SEPARATOR).filter(Boolean).flatMap(partCodes))].sort();
}

/** One string for comparing two reasons. */
export const reasonKey = (text: string | null): string => JSON.stringify(reasonCodes(text ?? ""));

/**
 * The text of a connection's row from its problems, at most MAX_REASON_TEXT long: whole parts while they leave room
 * for the codes of the rest, then those codes alone.
 */
export function reasonText(problems: readonly string[]): string {
  const parts = [...new Set(problems.flatMap((problem) => problem.split(SEPARATOR)).filter(Boolean))];
  const whole = parts.join(SEPARATOR);
  if (whole.length <= MAX_REASON_TEXT) return whole;
  for (let kept = parts.length - 1; kept >= 0; kept -= 1) {
    const head = parts.slice(0, kept);
    const told = new Set(head.flatMap(partCodes));
    const rest = reasonCodes(parts.slice(kept).join(SEPARATOR)).filter((code) => !told.has(code));
    const text = [...head, ...(rest.length > 0 ? [CODES_ONLY + rest.join(", ")] : [])].join(SEPARATOR);
    if (text.length <= MAX_REASON_TEXT) return text;
  }
  return whole.slice(0, MAX_REASON_TEXT);
}
