import { TextLink } from "@/components/admin/text-link";
import { type ChangeLine, headline, type JournalEntry } from "@/lib/journal-words/describe";

// The «Kas», «Ko» and «Izmaiņas» cells of a journal table, the same on the journal, a card's «Vēsture» and a run's page.

/** Who: the name, and below it what the row says besides (admin-journal-format.ts whoOf). */
export function JournalWho({ name, note }: { name: string; note: string | null }) {
  return (
    <>
      {name}
      {note && <span className="block text-xs">{note}</span>}
    </>
  );
}

/** What changed: the record's name in words, then where it belongs and what was done. `href` makes the name a link. */
export function JournalSubject({ entry, href }: { entry: JournalEntry; href?: string }) {
  const name = headline(entry);
  return (
    <>
      <span className="font-semibold text-club-navy">
        {href ? <TextLink href={href} title="Rādīt tikai šī ieraksta izmaiņas">{name}</TextLink> : name}
      </span>
      <span className="block text-xs font-normal text-slate-500">{[entry.context, entry.action].filter(Boolean).join(" · ")}</span>
    </>
  );
}

function Line({ line }: { line: ChangeLine }) {
  if (line.type === "note") return line.text;
  return (
    <>
      <span className="text-slate-500">{line.label}:</span>{" "}
      {line.type === "value" ? line.value : <>{line.before} <span className="text-club-red">→</span> {line.after}</>}
    </>
  );
}

export function JournalLines({ entry }: { entry: JournalEntry }) {
  // By place: two lines of one row may read alike.
  return entry.lines.map((line, at) => (
    <span key={at} className="block break-words text-club-navy [overflow-wrap:anywhere]"><Line line={line} /></span>
  ));
}
