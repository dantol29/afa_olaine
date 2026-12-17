"use client";

import Image from "next/image";
import { AppLink } from "@/components/app-link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  CircleUserRound,
  FileText,
  Goal,
  Handshake,
  Images,
  History,
  Lightbulb,
  House,
  Inbox,
  LogOut,
  MapPin,
  Medal,
  Menu,
  Newspaper,
  Palette,
  RefreshCw,
  Settings,
  Shield,
  Swords,
  Trophy,
  UserRound,
  UserRoundCog,
  UsersRound,
  X,
  type LucideIcon,
  DatabaseBackup,
  ChartColumn,
} from "lucide-react";

import { CountLabel } from "@/components/admin/count-label";
import { RUN_GOING_ATTRIBUTE } from "@/components/admin/sync/run-refresh";
import { MENU_COUNTS_PATH, type MenuCounts } from "@/lib/admin-menu-types";
import { PASSWORD_PATH } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { logout } from "@/app/admin/login/actions";

const HOME_HREF = "/admin";

/** `ownerOnly` items are left out of the others' menu; their screens refuse on their own (requireOwner). */
type NavItem = { href: string; label: string; icon: LucideIcon; ownerOnly?: boolean };

// Grouped as in the admin map; groups whose screens are not built yet are left out until they are.
const NAV_GROUPS: { label: string | null; items: NavItem[] }[] = [
  { label: null, items: [{ href: HOME_HREF, label: "Sākums", icon: House }] },
  {
    label: "Sports",
    items: [
      { href: "/admin/speles", label: "Spēles", icon: Goal },
      { href: "/admin/cempionati", label: "Čempionāti", icon: Medal },
      { href: "/admin/statistika", label: "Statistika", icon: ChartColumn },
      { href: "/admin/pretinieki", label: "Pretinieki", icon: Swords },
      { href: "/admin/vietas", label: "Vietas", icon: MapPin },
    ],
  },
  {
    label: "Klubs",
    items: [
      { href: "/admin/komandas", label: "Komandas", icon: Shield },
      { href: "/admin/speletaji", label: "Spēlētāji", icon: UserRound },
      { href: "/admin/vadiba", label: "Vadība", icon: UsersRound },
      { href: "/admin/sezonas", label: "Sezonas", icon: Trophy },
    ],
  },
  {
    label: "Ielāde",
    items: [
      { href: "/admin/ielade/parbaude", label: "Pārbaude", icon: RefreshCw },
      { href: "/admin/ielade/ieteikumi", label: "Ieteikumi", icon: Lightbulb },
      { href: "/admin/ielade/vesture", label: "Vēsture", icon: History },
      { href: "/admin/ielade/pieprasijumi", label: "Pieprasījumi", icon: Inbox },
    ],
  },
  {
    label: "Saturs",
    items: [
      { href: "/admin/events", label: "Pasākumi", icon: CalendarDays },
      { href: "/admin/club-pages", label: "Kluba lapas", icon: FileText },
      { href: "/admin/partners", label: "Sponsori", icon: Handshake },
      { href: "/admin/jaunumi", label: "Jaunumi", icon: Newspaper },
      { href: "/admin/site-settings", label: "Iestatījumi", icon: Settings },
    ],
  },
  {
    label: "Serviss",
    items: [
      { href: "/admin/zurnals", label: "Žurnāls", icon: History },
      { href: "/admin/lietotaji", label: "Lietotāji", icon: UserRoundCog, ownerOnly: true },
      { href: "/admin/diagnostika", label: "Diagnostika", icon: DatabaseBackup, ownerOnly: true },
      { href: "/admin/foto", label: "Neizmantotie foto", icon: Images, ownerOnly: true },
      { href: "/admin/stils", label: "Stils", icon: Palette, ownerOnly: true },
    ],
  },
];

/** While a load's page reloads itself every few seconds, the menu reads its numbers only this often. */
const RUN_GOING_READ_MS = 15_000;

/**
 * Read again on every change of screen and every new server render (a save). The numbers shown stay until the new
 * ones come, and stay if they do not.
 */
function useMenuCounts(pathname: string, stamp: number): MenuCounts | null {
  const [counts, setCounts] = useState<MenuCounts | null>(null);
  const lastRead = useRef({ pathname: "", at: 0 });
  useEffect(() => {
    const isSamePage = lastRead.current.pathname === pathname;
    if (isSamePage && Date.now() - lastRead.current.at < RUN_GOING_READ_MS && document.querySelector(`[${RUN_GOING_ATTRIBUTE}]`)) return;
    lastRead.current = { pathname, at: Date.now() };
    const abort = new AbortController();
    fetch(MENU_COUNTS_PATH, { signal: abort.signal, cache: "no-store" })
      .then((response) => (response.ok && !response.redirected ? response.json() as Promise<MenuCounts> : null))
      .then((next) => { if (next) setCounts(next); })
      // The menu works without its numbers, so a lost request is not reported.
      .catch(() => {});
    return () => abort.abort();
  }, [pathname, stamp]);
  return counts;
}

/** What stands at the right edge of a menu item: where action is expected a pill, a dot for a failed load, else a number. */
function MenuMark({ href, counts }: { href: string; counts: MenuCounts }) {
  const name = href.split("/").pop() ?? "";
  const waiting = href === HOME_HREF ? counts.urgent : name === "parbaude" ? counts.questions : name === "ieteikumi" ? counts.suggestions : null;
  if (waiting !== null) return <CountLabel count={waiting} tone="attention" hideZero className="ml-auto" />;
  if (name === "vesture") {
    return counts.loadFailed ? (
      <>
        <span aria-hidden="true" data-load-failed className="ml-auto size-2.5 shrink-0 rounded-full bg-danger-badge" />
        <span className="sr-only"> (pēdējā ielāde neizdevās)</span>
      </>
    ) : null;
  }
  return <CountLabel count={counts.lists[name]} isCapped={name === "speles" && counts.areGamesCapped} hideZero className="ml-auto" />;
}

function SidebarContent({ counts, isOwner, onNavigate }: { counts: MenuCounts | null; isOwner: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <>
      <div>
        <AppLink href="/admin" onClick={onNavigate} className="flex items-center gap-3 border-b border-white/15 pb-7">
          <Image
            src="/hero-logo.png"
            alt="AFA Olaine"
            width={64}
            height={64}
            className="size-14 object-contain"
          />
          <span className="font-heading text-2xl font-semibold uppercase leading-none">AFA Olaine<span className="mt-1 block text-xs tracking-[0.18em] text-brand">Administrācija</span></span>
        </AppLink>
        <nav aria-label="Administrācijas navigācija" className="mt-6 flex flex-col gap-1">
          {NAV_GROUPS.map((group) => (
            <div key={group.label ?? "home"} className="flex flex-col gap-1">
              {group.label && (
                <span className="mt-4 px-4 font-heading text-xs uppercase tracking-[0.18em] text-white/35">{group.label}</span>
              )}
              {group.items.filter((item) => isOwner || !item.ownerOnly).map((item) => {
                // Every admin path starts with the home path, so home is active only on itself.
                const isActive = item.href === HOME_HREF ? pathname === HOME_HREF : pathname.startsWith(item.href);
                const Icon = item.icon;
                return (
                  <AppLink
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      "flex min-h-control-lg items-center gap-3 border-l-2 px-4 py-2 font-heading text-base font-medium uppercase transition-colors",
                      isActive
                        ? "border-brand bg-brand/10 text-brand"
                        : "border-transparent text-white/65 hover:bg-white/5 hover:text-white",
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    {item.label}
                    {counts && <MenuMark href={item.href} counts={counts} />}
                  </AppLink>
                );
              })}
            </div>
          ))}
        </nav>
      </div>
      <div className="mt-8 border-t border-white/15 pt-6">
        <AppLink href="/" onClick={onNavigate} className="mb-4 flex items-center justify-between px-4 font-heading text-sm uppercase text-white/55 transition-colors hover:text-white">Atvērt mājaslapu<ArrowUpRight className="size-4" aria-hidden="true" /></AppLink>
        <AppLink href={PASSWORD_PATH} onClick={onNavigate} className="mb-4 flex items-center justify-between px-4 font-heading text-sm uppercase text-white/55 transition-colors hover:text-white">Mans konts<CircleUserRound className="size-4" aria-hidden="true" /></AppLink>
        <form action={logout}>
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 border border-white/35 px-3 py-3 font-heading text-base font-semibold uppercase text-white transition-colors hover:border-brand hover:text-brand"
          >
            <LogOut className="size-4" aria-hidden="true" />
            Iziet
          </button>
        </form>
      </div>
    </>
  );
}

export function AdminSidebar({ stamp, isOwner }: { stamp: number; isOwner: boolean }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const counts = useMenuCounts(pathname, stamp);

  return (
    <>
      {/* Mobile top bar */}
      <div className="flex items-center justify-between border-b border-white/15 bg-field px-6 py-3 lg:hidden">
        <AppLink href="/admin">
          <Image
            src="/hero-logo.png"
            alt="AFA Olaine"
            width={48}
            height={48}
            className="size-11 object-contain"
          />
        </AppLink>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Atvērt izvēlni"
          className="grid size-control-lg place-items-center border border-white/30 text-white transition-colors hover:border-brand"
        >
          <Menu className="h-5 w-5" />
        </button>
      </div>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col justify-between overflow-y-auto border-r border-white/15 bg-field p-6 lg:flex">
        <SidebarContent counts={counts} isOwner={isOwner} />
      </aside>

      {/* Mobile slide-out menu */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/75"
            onClick={() => setOpen(false)}
          />
          <div className="absolute inset-y-0 right-0 flex h-full w-[min(20rem,90vw)] flex-col justify-between overflow-y-auto border-l border-white/20 bg-field p-6 shadow-xl">
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Aizvērt izvēlni"
              className="absolute top-4 right-4 grid size-control-md place-items-center text-white/65 transition-colors hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarContent counts={counts} isOwner={isOwner} onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}
