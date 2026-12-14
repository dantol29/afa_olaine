import { requireOwner } from "@/lib/admin-session";

import { StyleGuide } from "./style-guide";

// Serviss → Stils: the site's colours, type and shared components on one page, drawn by the real code with invented
// data. It reads nothing and writes nothing.
export default async function AdminStylePage() {
  await requireOwner();
  return (
    <div>
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Stils</h1>
      <p className="mb-6 text-sm text-slate-600">
        Krāsas, fonti un kopīgie komponenti, kā tos zīmē pati vietne. Visi dati ir izdomāti; paraugi neko nedara un neko nesaglabā.
      </p>
      <StyleGuide />
    </div>
  );
}
