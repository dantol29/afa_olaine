import { asc } from "drizzle-orm";
import { AdminLink } from "@/components/admin/admin-link";
import { TableScroll } from "@/components/admin/table-scroll";

import { AdminSearch } from "@/components/admin/admin-search";
import { DeleteAction } from "@/components/admin/delete-action";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { ListOrderEditor, OrderGroup, OrderRow, RowArrows, RowMovedNote, RowPlace } from "@/components/admin/list-order";
import { db } from "@/db/client";
import { clubPages } from "@/db/schema";
import { listVersion } from "@/lib/admin-list-order";
import { requireAdmin } from "@/lib/admin-session";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { deleteClubPage, saveClubPagePlaces } from "./actions";
import { readClubPageCircles } from "./club-page-writes";

export default async function AdminClubPagesPage() {
  await requireAdmin();
  const [pages, circles] = await Promise.all([
    db.select().from(clubPages).orderBy(asc(clubPages.displayOrder), asc(clubPages.title)),
    readClubPageCircles(db),
  ]);
  return (
    <ListOrderEditor formId="club-pages-order" title="Saglabāt lapu secību?" action={saveClubPagePlaces} version={listVersion(circles)} effects={[TABLE_EFFECTS.clubPages]}>
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-club-navy"><CountLabel label="Kluba lapas" count={pages.length} /></h1>
          <p className="mt-1 text-sm text-slate-500">Pārvaldi lapas, kas redzamas galvenajā navigācijā.</p>
        </div>
        <AdminLink href="/admin/club-pages/new" className="shrink-0 rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark">+ Pievienot</AdminLink>
      </div>
      <AdminSearch placeholder="Meklēt kluba lapas…" />
      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead><tr className="border-b border-slate-200 text-slate-400">
            <th className="p-4 font-semibold"><span className="whitespace-nowrap">Nr. <HelpTip topic="clubPages.order" label="Secība izvēlnē" /></span></th><th className="p-4 font-semibold">Nosaukums</th>
            <th className="p-4 font-semibold">Saite</th><th className="p-4 font-semibold"><span className="whitespace-nowrap">Statuss <HelpTip topic="clubPages.list" label="Statuss" /></span></th><th className="p-4" />
          </tr></thead>
          <tbody>
            <OrderGroup
              id="pages"
              items={pages.map((page) => ({
                id: page.id,
                name: page.title,
                row: (
                  <OrderRow as="tr" data-admin-search-item={`${page.title} ${page.slug}`} className="border-b border-slate-100 last:border-0">
                    <td className="w-px p-4 whitespace-nowrap"><RowPlace /></td>
                    <td className="p-4 font-semibold text-club-navy"><TextLink href={`/admin/club-pages/${page.id}`}>{page.title}</TextLink><RowMovedNote /></td>
                    <td className="p-4 text-slate-500">/klubs/{page.slug}</td>
                    <td className="p-4"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${page.isPublished ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{page.isPublished ? "Publicēta" : "Melnraksts"}</span></td>
                    <td className="p-4"><div className="flex items-center justify-end gap-3">
                      {page.isPublished && <TextLink href={`/klubs/${page.slug}`} target="_blank" className="text-sm font-semibold text-club-red">Atvērt</TextLink>}
                      <DeleteAction compact before={<RowArrows />} action={deleteClubPage.bind(null, page.id)} title={`Dzēst lapu „${page.title}”?`} siteEffects={["Lapa un tās saite izvēlnē pazudīs."]} />
                    </div></td>
                  </OrderRow>
                ),
              }))}
            />
            {pages.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-slate-400">Vēl nav izveidota neviena kluba lapa.</td></tr>}
          </tbody>
        </table>
      </TableScroll>
    </ListOrderEditor>
  );
}
