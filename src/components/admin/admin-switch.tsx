import { AdminLink } from "@/components/admin/admin-link";
import { CountLabel } from "@/components/admin/count-label";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

// The second level under a card's tabs (a team's seasons, the lists of Ieteikumi): framed links, the open one marked.
// With `onSelect` they are buttons instead: the list is switched on the page, which keeps what was entered on it.

export type AdminSwitchItem = {
  key: string | number;
  label: string;
  /** Left out only where the switch works with `onSelect`. */
  href?: string;
  count?: number;
  attention?: boolean;
  /** Said after the number ("pašreizējā"). */
  note?: ReactNode;
};

export function AdminSwitch({ label, items, active, onSelect }: {
  label: string;
  items: AdminSwitchItem[];
  active: string | number;
  onSelect?: (key: AdminSwitchItem["key"]) => void;
}) {
  return (
    <nav aria-label={label} className="mb-5 flex flex-wrap gap-2">
      {items.map((item) => {
        const className = cn(
          "rounded-lg border bg-white px-3 py-1.5 text-sm font-semibold",
          item.key === active ? "border-club-red text-club-navy" : "border-slate-200 text-slate-500 hover:text-club-navy",
        );
        const content = (
          <>
            <CountLabel label={item.label} count={item.count} tone={item.attention ? "attention" : "quiet"} />
            {item.note}
          </>
        );
        return onSelect ? (
          <button key={item.key} type="button" aria-pressed={item.key === active} onClick={() => onSelect(item.key)} className={className}>{content}</button>
        ) : (
          <AdminLink key={item.key} href={item.href ?? ""} aria-current={item.key === active ? "page" : undefined} className={className}>{content}</AdminLink>
        );
      })}
    </nav>
  );
}
