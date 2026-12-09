import { AdminLink } from "@/components/admin/admin-link";
import { cn } from "@/lib/utils";

// Tabs of an admin card as plain links (`?tab=<key>`): each tab is its own page load, so a card reads only the data
// of the open tab and a tab can be linked to directly.

export function AdminTabs({ tabs, active }: { tabs: { key: string; label: string; href: string }[]; active: string }) {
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
          {tab.label}
        </AdminLink>
      ))}
    </nav>
  );
}
