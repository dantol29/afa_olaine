import { TEXT_LINK_CLASS } from "@/components/admin/text-link";
import { cn } from "@/lib/utils";

/** The one way to a table's file, the same on every page that has one. Not an AppLink: it answers with a file. */
export function CsvExportLink({ href }: { href: string }) {
  return (
    <a href={href} className={cn("text-sm font-semibold text-brand", TEXT_LINK_CLASS)}>
      Lejupielādēt CSV
    </a>
  );
}
