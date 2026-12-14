import { AdminTabs } from "@/components/admin/admin-tabs";
import { countIeladeTabs } from "@/lib/admin-sync-data";

const TABS = [
  { key: "parbaude", label: "Pārbaude", href: "/admin/ielade/parbaude" },
  { key: "ieteikumi", label: "Ieteikumi", href: "/admin/ielade/ieteikumi" },
  { key: "vesture", label: "Vēsture", href: "/admin/ielade/vesture" },
  { key: "pieprasijumi", label: "Pieprasījumi", href: "/admin/ielade/pieprasijumi" },
] as const;

/** The tabs read their own numbers, so every Ielāde screen shows the same ones. */
export async function IeladeTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  const counts = await countIeladeTabs();
  const numbers = {
    parbaude: { count: counts.questions, attention: true },
    ieteikumi: { count: counts.suggestions, attention: true },
    vesture: { count: counts.runs },
    pieprasijumi: { count: counts.requests },
  };
  return <AdminTabs active={active} tabs={TABS.map((tab) => ({ ...tab, ...numbers[tab.key] }))} />;
}
