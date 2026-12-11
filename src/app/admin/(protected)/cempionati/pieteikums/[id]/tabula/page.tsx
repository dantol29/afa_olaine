import Image from "next/image";
import { notFound } from "next/navigation";

import { TableScroll } from "@/components/admin/table-scroll";
import { TEXT_LINK_CLASS, TextLink } from "@/components/admin/text-link";
import { requireAdmin } from "@/lib/admin-session";
import { loadEntryCard, loadEntrySources } from "@/lib/admin-sports-data";
import { loadHomeStandingsLink, readEntryStandings } from "@/lib/league-standings-server";
import { STANDINGS_LINK_NAME } from "@/lib/rules/home-championship";
import { standingsAlarm } from "@/lib/rules/warnings";
import type { StandingRow } from "@/lib/standings";

// «Testēt tabulu»: reads the saved table address of one connection by the homepage's own rule and shows what came out.
// It writes nothing.

export default async function EntryStandingsTestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ avots?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { avots }] = await Promise.all([params, searchParams]);
  const entryId = Number(id);
  if (!Number.isSafeInteger(entryId)) notFound();
  const entry = await loadEntryCard(entryId);
  const source = entry && (await loadEntrySources(entry.id)).find((candidate) => String(candidate.id) === avots);
  const url = source?.links.find((link) => link.name === STANDINGS_LINK_NAME)?.url;
  if (!entry || !url) notFound();
  const [read, homeLink] = await Promise.all([readEntryStandings(entry.id, url), loadHomeStandingsLink()]);
  const isHomeTable = homeLink?.entryId === entry.id && homeLink.url === url;

  return (
    <div>
      <p className="mb-2 text-sm">
        <TextLink href={`/admin/cempionati/pieteikums/${entry.id}?tab=avoti`}>← {entry.name}: avoti</TextLink>
      </p>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Testēt tabulu: {entry.name}</h1>
      <p className="mb-4 text-sm break-all text-slate-500">
        <a href={url} target="_blank" rel="noreferrer" className={TEXT_LINK_CLASS}>{url}</a>
      </p>

      {read.status === "readFailed" && (
        <div role="alert" className="rounded-xl border border-club-red/30 bg-red-50 p-4 text-sm text-club-red">
          <p className="font-semibold">
            Neizdevās ielādēt tabulu no šī URL. Pārliecinies, ka tas ir derīgs LFF sacensību URL — atver savu sacensību lapu lff.lv
            un atver &quot;Tabula&quot; cilni (nevis &quot;Visas spēles&quot;), tad kopē šo URL:
          </p>
          <p className="mt-1 break-words text-xs">{standingsAlarm(read)}</p>
          <Image
            src="/lff-url-instructions.png"
            alt={'LFF vietnē atver "Tabula" cilni un kopē šīs lapas URL'}
            width={1200}
            height={440}
            className="mt-3 h-auto w-full max-w-3xl rounded-lg border border-slate-200"
          />
        </div>
      )}
      {read.status === "ok" && (
        <p role="status" className="mb-3 text-sm font-semibold text-emerald-700">
          Atrastas {read.tables[read.ours.tableIndex].length} komandas; mūsu rinda izcelta.
        </p>
      )}
      {read.status === "noOurRow" && (
        <div role="alert" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-800">
          <p>Tabulā nav atrasta mūsu komanda — mājaslapā tabula netiks rādīta. Pārbaudiet pieteikuma nosaukuma variantus vai LFF numuru.</p>
          <p className="mt-1">
            <TextLink href={`/admin/cempionati/pieteikums/${entry.id}?tab=varianti`}>Atvērt pieteikuma variantus</TextLink>
          </p>
        </div>
      )}
      {read.status === "ok" && <StandingsTable rows={read.tables[read.ours.tableIndex]} ourRow={read.ours.rowIndex} />}
      {read.status === "noOurRow" && read.tables.map((rows, index) => <StandingsTable key={index} rows={rows} ourRow={null} />)}

      {!isHomeTable && (
        <p className="mt-4 text-xs text-slate-400">
          Šī nav tabula, ko pašlaik rāda sākumlapā: tur ir galvenā čempionāta tabula pieteikumam ar pamatkomandu.
        </p>
      )}
    </div>
  );
}

function StandingsTable({ rows, ourRow }: { rows: StandingRow[]; ourRow: number | null }) {
  return (
    <div className="mb-4 max-w-2xl">
      <TableScroll size="plain">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Komanda</th>
              <th className="px-3 py-2 text-right">Spēles</th>
              <th className="px-3 py-2 text-right">Punkti</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} aria-current={index === ourRow || undefined} className={`border-b border-slate-100 last:border-0 ${index === ourRow ? "bg-amber-100 font-bold" : ""}`}>
                <td className="px-3 py-2 text-slate-500">{row.pos}</td>
                <td className="px-3 py-2 text-club-navy">{row.team}</td>
                <td className="px-3 py-2 text-right text-club-navy">{row.played}</td>
                <td className="px-3 py-2 text-right text-club-navy">{row.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
