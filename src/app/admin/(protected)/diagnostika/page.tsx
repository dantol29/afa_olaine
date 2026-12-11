import { HelpTip } from "@/components/admin/help-tip";
import { requireOwner } from "@/lib/admin-session";
// Serviss → Diagnostika: one button, a masked copy of the database with a manifest, for finding out what went wrong
// without access to the site. A plain link, no `download` attribute: the address answers with a file (its
// Content-Disposition makes the browser save it) or, when refused, with a text that must be seen.
export default async function AdminDiagnosticsPage() {
  await requireOwner();
  return (
    <div>
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Diagnostika</h1>
      <section className="rounded-xl bg-white p-6 shadow-sm">
        <p className="mb-3 text-sm text-slate-600">
          Zip fails ar datubāzes kopiju (<code>app.db</code>) un aprakstu (<code>MANIFEST.md</code>, <code>manifest.json</code>): tabulas,
          pēdējās ielādes, atvērtie jautājumi, pieprasījumu kopsavilkums, kā lasīt. No kopijas ir izņemts e-pasta adreses lauks,
          pieteikšanās mēģinājumi un lietotāju vārdi, e-pasti un paroļu dati; paroļu un atslēgu failā nav.
        </p>
        <p className="mb-5 rounded-lg bg-club-gray-light p-3 text-sm font-semibold text-club-red">
          Fails satur bērnu personas datus (vārdus, dzimšanas datumus). Nevienam to nesūtiet.
        </p>
        {/* Not an AdminLink: it answers with a file, not a page of the admin. */}
        <a
          href="/admin/diagnostika/lejupielade"
          className="inline-block rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
        >
          Lejupielādēt datubāzes kopiju
        </a>{" "}
        <HelpTip topic="diagnostics.download" label="Datubāzes kopija" />
        <p className="mt-3 text-xs text-slate-400">Kopijas izveide var ilgt dažas sekundes. Ja kopiju izveidot nevar (nepietiek vietas, datubāze pārāk liela, izveide jau notiek), atvērsies lapa ar paziņojumu.</p>
      </section>
    </div>
  );
}
