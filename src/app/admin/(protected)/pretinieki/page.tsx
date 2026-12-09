import { Pencil } from "lucide-react";
import Image from "next/image";

import { AdminLink } from "@/components/admin/admin-link";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { loadOpponentList, loadSportTabs } from "@/lib/admin-sports-data";

import { deleteOpponent } from "./actions";

const LOGO_SIZE = 32;

export default async function AdminOpponentsPage({ searchParams }: { searchParams: Promise<{ veids?: string }> }) {
  const { veids } = await searchParams;
  const sports = await loadSportTabs();
  const sport = sports.find((candidate) => String(candidate.id) === veids) ?? sports[0];
  const opponents = sport ? await loadOpponentList(sport.id) : [];

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy">Pretinieki</h1>
        {sport && (
          <AdminLink
            href={`/admin/pretinieki/new?veids=${sport.id}`}
            className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
          >
            + Pievienot
          </AdminLink>
        )}
      </div>

      {!sport && <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Vēl nav neviena sporta veida.</p>}
      {sport && (
        <>
          <AdminTabs active={String(sport.id)} tabs={sports.map((tab) => ({ key: String(tab.id), label: tab.name, href: `/admin/pretinieki?veids=${tab.id}` }))} />
          <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-400">
                <th className="p-4 font-semibold">Logo</th>
                <th className="p-4 font-semibold">Nosaukums</th>
                <th className="p-4 font-semibold">Spēles</th>
                <th className="p-4" />
              </tr>
            </thead>
            <tbody>
              {opponents.map((opponent) => (
                <tr key={opponent.id} className="border-b border-slate-100 last:border-0">
                  <td className="p-4">
                    {opponent.logoUrl
                      ? <Image src={opponent.logoUrl} alt={opponent.name} width={LOGO_SIZE} height={LOGO_SIZE} className="size-8 object-contain" />
                      : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="p-4 font-semibold text-club-navy">
                    <AdminLink href={`/admin/pretinieki/${opponent.id}`} className="hover:underline">{opponent.name}</AdminLink>
                  </td>
                  <td className="p-4 text-slate-500">{opponent.games}</td>
                  <td className="p-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <AdminLink
                        href={`/admin/pretinieki/${opponent.id}`}
                        aria-label={`Rediģēt pretinieku "${opponent.name}"`}
                        title="Rediģēt"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy transition hover:bg-club-gray-light"
                      >
                        <Pencil className="h-4 w-4" />
                      </AdminLink>
                      <RefusableDeleteButton action={deleteOpponent.bind(null, opponent.id)} confirmMessage={`Dzēst pretinieku "${opponent.name}"?`} />
                    </div>
                  </td>
                </tr>
              ))}
              {opponents.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-slate-400">Šim sporta veidam vēl nav pretinieku.</td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
