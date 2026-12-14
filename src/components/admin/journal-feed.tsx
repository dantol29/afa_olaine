import { JournalLines, JournalSubject, JournalWho } from "@/components/admin/journal-words";
import { formatJournalClock, formatJournalDay, groupJournalByDay } from "@/lib/admin-journal-format";
import type { JournalEntry } from "@/lib/journal-words/describe";

// The journal as a feed: a heading for each day and under it that day's entries, each with its time, who, what and the
// changes. Where there is no room for four columns the time stands beside the rest.

export type JournalFeedEntry = {
  id: number;
  createdAt: number;
  who: { name: string; note: string | null };
  words: JournalEntry;
  /** Where the record's name leads: the journal of that record alone. */
  href?: string;
};

export function JournalFeed({ entries }: { entries: JournalFeedEntry[] }) {
  if (entries.length === 0) {
    return <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Izmaiņu nav. Izmēģiniet citus filtrus.</p>;
  }
  return (
    <div className="@container flex flex-col gap-6">
      {groupJournalByDay(entries).map(({ day, rows }) => (
        <section key={day} aria-labelledby={`journal-day-${day}`}>
          <h2 id={`journal-day-${day}`} className="mb-2 text-sm font-bold text-club-navy">{formatJournalDay(day)}</h2>
          <ul className="rounded-xl bg-white text-sm shadow-sm">
            {rows.map((row) => (
              <li key={row.id} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-slate-100 p-4 last:border-0 @3xl:grid-cols-[3rem_9rem_minmax(0,2fr)_minmax(0,3fr)]">
                <time dateTime={new Date(row.createdAt).toISOString()} className="tabular-nums text-slate-500">{formatJournalClock(row.createdAt)}</time>
                <div className="min-w-0 break-words text-slate-500"><JournalWho {...row.who} /></div>
                <div className="col-start-2 min-w-0 break-words @3xl:col-start-auto"><JournalSubject entry={row.words} href={row.href} /></div>
                <div className="col-start-2 min-w-0 text-xs text-slate-500 @3xl:col-start-auto"><JournalLines entry={row.words} /></div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
