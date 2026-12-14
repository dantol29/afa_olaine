import { AdminLink } from "@/components/admin/admin-link";
import { CountLabel } from "@/components/admin/count-label";
import { cn } from "@/lib/utils";

// Tabs of an admin card as plain links (`?tab=<key>`): each tab is its own page load, so a card reads only the data
// of the open tab and a tab can be linked to directly.

export type AdminTab = {
  key: string;
  label: string;
  href: string;
  /** How much the tab holds; left out for a tab that is not a list (Pamati, a card's Vēsture). */
  count?: number;
  /** The number is work waiting for the admin. */
  attention?: boolean;
};

export function AdminTabs({ tabs, active }: { tabs: AdminTab[]; active: string }) {
  return (
    <nav aria-label="Cilnes" className="mb-6 flex flex-wrap gap-2 border-b border-slate-200">
      {tabs.map((tab) => (
        <AdminLink
          key={tab.key}
          href={tab.href}
          aria-current={tab.key === active ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition",
            tab.key === active ? "border-club-red text-club-navy" : "border-transparent text-slate-400 hover:text-club-navy",
          )}
        >
          <CountLabel label={tab.label} count={tab.count} tone={tab.attention ? "attention" : "quiet"} />
        </AdminLink>
      ))}
    </nav>
  );
}
