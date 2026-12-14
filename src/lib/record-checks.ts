// What keeps a stored record from being saved by the limits and date rules. The forms' saves use these, and so can a
// script that counts stored records: they take plain values, as a database row has them.

import { type EventDatesIssue, eventDatesIssue } from "@/lib/event-dates";
import {
  isIsoDate, MAX_ARTICLE_EXCERPT_LENGTH, MAX_ARTICLE_TITLE_LENGTH, MAX_EVENT_PLACE_LENGTH, MAX_EVENT_TITLE_LENGTH,
  MAX_PERIOD_MINUTES, MAX_PERIODS, textLength,
} from "@/lib/record-limits";

/** `kind` is stable, for counting; `message` is what the admin reads. */
export type RecordProblem = {
  kind: "title-length" | "excerpt-length" | "date" | "place-length" | "regulation" | EventDatesIssue["kind"];
  message: string;
};

function tooLong(kind: RecordProblem["kind"], label: string, value: string, max: number): RecordProblem[] {
  return textLength(value) > max ? [{ kind, message: `${label} nedrīkst būt garāks par ${max} zīmēm.` }] : [];
}

export function articleFieldProblems(article: { title: string; excerpt: string; date: string }): RecordProblem[] {
  return [
    ...tooLong("title-length", "Virsraksts", article.title, MAX_ARTICLE_TITLE_LENGTH),
    ...tooLong("excerpt-length", "Ievads", article.excerpt, MAX_ARTICLE_EXCERPT_LENGTH),
    ...(isIsoDate(article.date) ? [] : [{ kind: "date" as const, message: "Datums nav derīgs." }]),
  ];
}

/** `location` is the event's place as named: the typed text, or a stored event's venue name. */
export function eventFieldProblems(event: {
  title: string; date: string; startTime: string; endDate: string | null; endTime: string; location: string;
}): RecordProblem[] {
  const dates = eventDatesIssue(event.date, event.startTime, event.endDate, event.endTime);
  return [
    ...tooLong("title-length", "Nosaukums", event.title, MAX_EVENT_TITLE_LENGTH),
    ...(dates ? [dates] : []),
    ...tooLong("place-length", "Vietas nosaukums", event.location, MAX_EVENT_PLACE_LENGTH),
  ];
}

/** The upper limits of a regulation; that the numbers are positive and given together is checked by the form. */
export function regulationProblems(periods: number | null, periodMinutes: number | null): RecordProblem[] {
  return (periods ?? 0) > MAX_PERIODS || (periodMinutes ?? 0) > MAX_PERIOD_MINUTES
    ? [{ kind: "regulation", message: `Puslaiku var būt ne vairāk kā ${MAX_PERIODS}, minūšu puslaikā — ne vairāk kā ${MAX_PERIOD_MINUTES}.` }]
    : [];
}
