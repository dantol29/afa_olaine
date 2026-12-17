import { toCsv, type CsvColumn } from "@/lib/csv";
import { crossSiteRefusal } from "@/lib/diagnostics/download";

const REFUSAL_TEXT = "Failu var lejupielādēt tikai no administrācijas lapas.";

/**
 * The answer of every table export. The route checks the session first; this refuses a request another site caused,
 * and nothing keeps a copy. `name` is written in Latin letters and carries no person's name.
 */
export function respondWithCsv<Row>(request: Request, name: string, columns: readonly CsvColumn<Row>[], rows: readonly Row[]): Response {
  const crossSite = crossSiteRefusal(request.headers, REFUSAL_TEXT);
  if (crossSite) return crossSite;
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Riga" }).format(new Date());
  return new Response(toCsv(columns, rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}-${date}.csv"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
