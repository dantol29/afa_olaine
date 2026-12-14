import { stat } from "node:fs/promises";

import { CountLabel } from "@/components/admin/count-label";
import { requireOwner } from "@/lib/admin-session";
import { formatFullDate } from "@/lib/date-display";
import { uploadedFilePath } from "@/lib/uploads";

import { deleteFiles, deletePhotos } from "./actions";
import { findOrphanFiles, type OrphanFile } from "./orphan-files";
import { findUnusedPhotos } from "./photo-writes";
import { type UnusedItem, UnusedGroup } from "./unused-group";

const RIGA_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Riga", year: "numeric", month: "2-digit", day: "2-digit" });
/** Emblems a championship's form offers to choose from, attached or not (cempionati/championship-writes.ts). */
const LEAGUE_LOGOS = "/uploads/leagues/";

const day = (time: number) => formatFullDate(RIGA_DATE.format(time));
const sizeText = (bytes: number) => `fails serverī · ${Math.max(1, Math.round(bytes / 1024))} KB`;

async function describePhoto({ id, url, createdAt }: { id: number; url: string; createdAt: number }): Promise<UnusedItem> {
  const common = { key: id, src: url, isLeagueLogo: url.startsWith(LEAGUE_LOGOS), hasFile: false, added: `Pievienots ${day(createdAt)}` };
  if (!url.startsWith("/")) return { ...common, source: `ārēja saite · ${URL.parse(url)?.host ?? url}` };
  const file = uploadedFilePath(url);
  // A picture of the site itself (public/), not an upload: only its record can be removed.
  if (!file) return { ...common, source: "mājaslapas fails" };
  const size = await stat(file).then((found) => (found.isFile() ? found.size : null), () => null);
  if (size === null) return { ...common, source: "fails serverī nav atrasts" };
  return { ...common, hasFile: true, added: `Augšupielādēts ${day(createdAt)}`, source: sizeText(size) };
}

function describeFile({ path, size, modifiedAt }: OrphanFile): UnusedItem {
  // A file put there by hand may have a name the address has to encode.
  const src = `/uploads/${path.split("/").map(encodeURIComponent).join("/")}`;
  return { key: path, src, added: `Augšupielādēts ${day(modifiedAt)}`, source: sizeText(size), hasFile: true, isLeagueLogo: false };
}

export default async function AdminUnusedPhotosPage() {
  await requireOwner();
  const records = await Promise.all((await findUnusedPhotos()).map(describePhoto));
  const files = (await findOrphanFiles()).map(describeFile);
  const total = records.length + files.length;

  return (
    <div>
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy"><CountLabel label="Neizmantotie foto" count={total} /></h1>
      {total === 0 ? (
        <p className="rounded-xl bg-white p-6 text-sm text-slate-500 shadow-sm">Neizmantotu foto nav.</p>
      ) : (
        <>
          <p className="mb-6 text-sm text-slate-500">Šos foto neizmanto neviena lapa. Pieskarieties attēlam, lai to redzētu lielu.</p>
          <div className="flex flex-col gap-10">
            {records.length > 0 && <UnusedGroup kind="records" title="Ieraksti datubāzē" items={records} remove={deletePhotos} />}
            {files.length > 0 && <UnusedGroup kind="files" title="Faili serverī bez ieraksta" items={files} remove={deleteFiles} />}
          </div>
        </>
      )}
    </div>
  );
}
