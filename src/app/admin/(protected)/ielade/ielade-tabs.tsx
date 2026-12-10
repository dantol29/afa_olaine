import { AdminTabs } from "@/components/admin/admin-tabs";

const TABS = [
  { key: "parbaude", label: "Pārbaude", href: "/admin/ielade/parbaude" },
  { key: "ieteikumi", label: "Ieteikumi", href: "/admin/ielade/ieteikumi" },
  { key: "vesture", label: "Vēsture", href: "/admin/ielade/vesture" },
  { key: "pieprasijumi", label: "Pieprasījumi", href: "/admin/ielade/pieprasijumi" },
] as const;

export function IeladeTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  return <AdminTabs active={active} tabs={TABS.map((tab) => ({ ...tab }))} />;
}
