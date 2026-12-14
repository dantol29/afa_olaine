// Helpers shared by the page parsers: loading, text, dates, times, minutes and numbers from links.
import * as cheerio from "cheerio";
import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";

import { absoluteLffUrl, normalizeLffText } from "@/lib/lff-fetch";
import { failed, type Failed, type HhMm, type IsoDate, type SourceText } from "./result";

export const normalizeText = normalizeLffText;
export const absoluteUrl = absoluteLffUrl;

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;
const MAX_SECONDS = 59;
const HTML_TAG = /<(html|body|div|table|ul|section|main)\b/i;

const ENDS_WITH_TAG = /<\/html>$/i;
const TAG_THEN_COMMENT = /<\/html>\s*<!--/i;
const COMMENT_CLOSE = "-->";

/** True when the text ends with the closing html tag, followed by nothing but spaces and comments (Viola adds a timing
 *  comment there). Cheerio closes open tags silently, so a page cut off in the middle would otherwise be read as a
 *  shorter, complete one. Asked in two simple looks: one expression for "any number of comments" takes exponential time
 *  on a page with many of them, and the sync runs in the site's own process. */
export function hasPageEnd(html: string): boolean {
  const text = html.trimEnd();
  if (ENDS_WITH_TAG.test(text)) return true;
  if (!text.endsWith(COMMENT_CLOSE)) return false;
  // Comments after the tag: the first opens right after it, and the text ends where one closes (not inside the opener).
  const tail = TAG_THEN_COMMENT.exec(text);
  return tail !== null && tail.index + tail[0].length <= text.length - COMMENT_CLOSE.length;
}

export const TRUNCATED_PAGE_DETAIL = "the page does not end with </html>: it may be cut off";

/** Loads a page; null when the text is not HTML at all. */
export function loadHtml(html: unknown): CheerioAPI | null {
  if (typeof html !== "string" || !HTML_TAG.test(html)) return null;
  return cheerio.load(html);
}

/** Loads a page that must be whole: `failed notHtml` for text that is not a page, `failed layoutUnknown` for one cut off. */
export function loadWholePage(html: unknown): CheerioAPI | Failed {
  const $ = loadHtml(html);
  if (!$) return failed("notHtml", "the text is not an HTML page");
  if (typeof html !== "string" || !hasPageEnd(html)) return failed("layoutUnknown", TRUNCATED_PAGE_DETAIL);
  return $;
}

export function textOf(element: Cheerio<AnyNode>): SourceText {
  return normalizeText(element.text());
}

/** Letters without case and diacritics, for tables keyed by words ("jūn" and "jun" are the same month). */
export function foldText(value: string): string {
  return normalizeText(value).toLocaleLowerCase("lv").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// Short and long Latvian month names, folded (long vowels and the like removed). One table for every page type.
const MONTHS: Record<string, number> = {
  jan: 1, janvaris: 1, feb: 2, februaris: 2, mar: 3, marts: 3, apr: 4, aprilis: 4, mai: 5, maijs: 5,
  jun: 6, junijs: 6, jul: 7, julijs: 7, aug: 8, augusts: 8, sep: 9, septembris: 9,
  okt: 10, oktobris: 10, nov: 11, novembris: 11, dec: 12, decembris: 12,
};

export function parseMonthName(value: string): number | null {
  return MONTHS[foldText(value).replace(/\./g, "")] ?? null;
}

/** 'YYYY-MM-DD' for a real calendar day; null otherwise. */
export function makeIsoDate(year: number, month: number, day: number): IsoDate | null {
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** '07.05.1990.' (a trailing dot is allowed) or '22.11.2026'. */
export function parseDottedDate(value: string): IsoDate | null {
  const match = normalizeText(value).match(/(?:^|\D)(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\.|\D|$)/);
  return match ? makeIsoDate(Number(match[3]), Number(match[2]), Number(match[1])) : null;
}

/** Day, month name and year as separate texts: '11', 'apr', '2026'. */
export function parseNamedMonthDate(day: string, month: string, year: string): IsoDate | null {
  const monthNumber = parseMonthName(month);
  if (monthNumber === null || !/^\d{1,2}$/.test(normalizeText(day)) || !/^\d{4}$/.test(normalizeText(year))) return null;
  return makeIsoDate(Number(normalizeText(year)), monthNumber, Number(normalizeText(day)));
}

/** '14:00' or '9:05' (as the only content, or a whole word inside the text); null if there is no time. */
export function parseHhMm(value: string): HhMm | null {
  const match = normalizeText(value).match(/(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?:\s|$)/);
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : null;
}

export type MinuteReading =
  | { kind: "minute"; minute: number; seconds: number | null; addedMinutes: number | null }
  | { kind: "unknown" } // the source shows '-': the minute is not known
  | { kind: "shootout" } // 'P': a kick of the penalty shootout
  | { kind: "unreadable" };

const QUOTE = "[’'′]?";
const PLAIN_MINUTE = new RegExp(`^(\\d{1,3})(?:\\+(\\d{1,2}))?\\s*${QUOTE}$`);
const MINUTE_WITH_SECONDS = new RegExp(`^(\\d{1,3}):(\\d{2})\\s*${QUOTE}$`);

/** Reads the text of a game-feed minute: '11’', '90+3’', '18:44' (futsal, with seconds), '-' or 'P'. */
export function parseMinute(value: string): MinuteReading {
  const text = normalizeText(value);
  if (text === "-") return { kind: "unknown" };
  if (text === "P") return { kind: "shootout" };
  const plain = text.match(PLAIN_MINUTE);
  if (plain) return { kind: "minute", minute: Number(plain[1]), seconds: null, addedMinutes: plain[2] === undefined ? null : Number(plain[2]) };
  const withSeconds = text.match(MINUTE_WITH_SECONDS);
  if (withSeconds && Number(withSeconds[2]) <= MAX_SECONDS) {
    return { kind: "minute", minute: Number(withSeconds[1]), seconds: Number(withSeconds[2]), addedMinutes: null };
  }
  return { kind: "unreadable" };
}

/** The number at the end of the path of a link like '/klubi/some-club-13841/?cid=1' or '/speles/a-b-23536946/'. */
export function trailingIdFromPath(href: string | undefined): string | null {
  if (!href) return null;
  const path = href.split(/[?#]/)[0];
  const match = path.match(/-(\d+)\/?$/);
  return match ? match[1] : null;
}

export function queryParam(href: string | undefined, name: string): string | null {
  if (!href) return null;
  try {
    return new URL(href, "https://example.invalid/").searchParams.get(name);
  } catch {
    return null;
  }
}

/** A whole number from text like '1542'; null for anything else. */
export function parseCount(value: string): number | null {
  const text = normalizeText(value);
  return /^\d+$/.test(text) ? Number(text) : null;
}
