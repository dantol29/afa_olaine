// The admin home. Its warnings (games without a score, clashes, players without a team…) were built on the old tables
// and come back on schema 1.0.0 with the warnings and hints of the new admin.
export default function AdminHomePage() {
  return (
    <div className="max-w-4xl">
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Uzmanību</h1>
      <p className="rounded-xl bg-white p-8 text-center text-sm font-semibold text-club-navy shadow-sm">
        Brīdinājumi atgriezīsies kopā ar jauno administrācijas daļu.
      </p>
    </div>
  );
}
