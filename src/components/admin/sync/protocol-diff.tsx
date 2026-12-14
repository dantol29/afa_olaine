// What replacing a game's protocol changes, on a suggestion's card: the differences first, then both protocols side by
// side (one under the other on a phone). A changed row has a sign as well as a colour.
import {
  CHANGE_SIGNS, NO_CHANGES_TEXT, type ProtocolDiff, type ProtocolLine, type ProtocolSection, protocolChangeText, protocolWaitingText, SECTION_TITLES,
} from "@/lib/admin-sync/protocol-diff";

const MARKED: Readonly<Record<ProtocolLine["mark"], string>> = {
  same: "text-club-navy", changed: "bg-amber-50 text-amber-700", added: "bg-emerald-50 text-emerald-700", removed: "bg-red-50 text-red-700 line-through",
};
const SECTIONS = Object.keys(SECTION_TITLES) as ProtocolSection[];

/** `connection`: whose protocol is shown, where the card offers several. */
export function ProtocolDifference({ diff, connection }: { diff: ProtocolDiff; connection: string | null }) {
  const waiting = protocolWaitingText(diff);
  return (
    <div className="mt-3 flex flex-col gap-3 text-sm">
      <div>
        <h4 className="text-xs font-bold text-slate-500">Atšķirības{connection ? `: ${connection}` : ""}</h4>
        {diff.changes.length === 0 ? <p className="text-club-navy">{NO_CHANGES_TEXT}</p> : (
          <ul>
            {diff.changes.map((change, index) => (
              <li key={index} className="flex gap-2 break-words text-club-navy">
                <span aria-hidden className="w-3 shrink-0 font-bold text-amber-700">{CHANGE_SIGNS[change.mark]}</span>
                <span className="min-w-0">{protocolChangeText(change)}</span>
              </li>
            ))}
          </ul>
        )}
        {waiting && <p className="mt-1 font-semibold text-amber-700">{waiting}</p>}
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Column title="Tagad" lines={diff.was} />
        <Column title="Jaunais" lines={diff.becomes} />
      </div>
    </div>
  );
}

function Column({ title, lines }: { title: string; lines: ProtocolLine[] }) {
  return (
    <section aria-label={title} className="min-w-0 border border-slate-200 p-3">
      <h4 className="font-bold text-club-navy">{title}</h4>
      {lines.length === 0 && <p className="text-slate-500">Protokols ir tukšs.</p>}
      {SECTIONS.map((section) => {
        const own = lines.filter((line) => line.section === section);
        if (own.length === 0) return null;
        return (
          <div key={section} className="mt-2">
            <h5 className="text-xs font-bold text-slate-500">{SECTION_TITLES[section]}</h5>
            <ul>
              {own.map((line) => (
                <li key={line.slot} className={`flex gap-2 break-words px-1 ${MARKED[line.mark]}`}>
                  <span aria-hidden className="w-3 shrink-0 font-bold">{line.mark === "same" ? "" : CHANGE_SIGNS[line.mark]}</span>
                  <span className="min-w-0">
                    {line.mark !== "same" && <span className="sr-only">{MARK_WORDS[line.mark]}: </span>}
                    {line.section === "events" || line.section === "referees" ? `${line.label}: ` : line.side ? `${line.side}: ` : ""}{line.text}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

const MARK_WORDS = { changed: "mainīts", added: "pievienots", removed: "noņemts" } as const;
