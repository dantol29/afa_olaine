"use client";

import { Bold, CalendarDays, ChevronLeft, Copy, Menu, Share2, Trash2, X } from "lucide-react";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { AdminSearch } from "@/components/admin/admin-search";
import { AdminSwitch } from "@/components/admin/admin-switch";
import { CountLabel } from "@/components/admin/count-label";
import { DateField } from "@/components/admin/date-field";
import { DeleteAction } from "@/components/admin/delete-action";
import { FilterSubmitButton } from "@/components/admin/filter-submit-button";
import { HelpTip } from "@/components/admin/help-tip";
import { MoveButtons } from "@/components/admin/move-buttons";
import { SaveButton } from "@/components/admin/save-button";
import { TimeSelect } from "@/components/admin/time-select";
import { TeamFilterSelect } from "@/components/team-filter-select";

import { Section } from "./section";
import { SIZE_SAMPLES, type SizeSample } from "./sizes-data";

// «Izmēri»: every size the controls come in, side by side. The heights are measured in the browser, never typed, and
// within a group the samples stand from the lowest to the highest.

const GROUPS: { id: SizeSample["group"]; title: string }[] = [
  { id: "fields", title: "Lauki: veidlapas, filtri, tabulas" },
  { id: "main", title: "Galvenās pogas: veidlapas, filtri, logi" },
  { id: "rows", title: "Tabulu rindu un sīkās pogas" },
  { id: "icons", title: "Tikai ikona" },
  { id: "choices", title: "Lielās izvēles pogas un kalendāri" },
  { id: "public", title: "Publiskā daļa" },
];

const ICONS = { trash: Trash2, x: X, left: ChevronLeft, menu: Menu, bold: Bold, copy: Copy, share: Share2 };
const CONTEXT_CLASS = { compact: "text-sm", filter: "admin-filter-bar", dialog: "text-sm", small: "text-sm", login: "", popup: "" };
const TENTHS = 10;
/** Which element of a shared component is the control, where it is not the first one found. */
const MEASURED: Partial<Record<NonNullable<SizeSample["render"]>, string>> = { date: ".admin-field", search: "input", time: "select" };
// A neighbour in the same row, as the real place has it: the row stretches both to the taller one.
const QUIET_LINK = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:border-club-red";

const nothing = () => {};
const answerNothing = async () => undefined;

function component(sample: SizeSample) {
  switch (sample.render) {
    case "search": return <AdminSearch placeholder={sample.text} />;
    case "date": return <DateField label="Datums" value="2026-12-12" onChange={nothing} />;
    case "time": return <TimeSelect name="izmers-laiks" label="Laiks" value="18:30" onChange={nothing} />;
    case "save": return <SaveButton label={sample.text} pending={false} />;
    case "save-count": return <SaveButton label={<CountLabel label={sample.text} count={2} tone="inherit" />} pending={false} />;
    case "switch-count": return <AdminSwitch label="Sezonas" active={1} onSelect={nothing} items={[{ key: 1, label: sample.text, count: 3 }]} />;
    case "filter": return <FilterSubmitButton />;
    case "delete": return <DeleteAction action={answerNothing} title="Dzēst paraugu?" />;
    case "delete-compact": return <DeleteAction compact action={answerNothing} title="Dzēst paraugu?" />;
    case "move": return <MoveButtons label="Paraugs" isFirst={false} isLast={false} onMove={nothing} />;
    case "help": return <HelpTip topic="player.namesake" label="tāds pats vārds" />;
    case "team-filter": return <TeamFilterSelect teamOptions={[{ id: 1, name: sample.text, sport: "Futbols" }]} teamId={1} onChange={nothing} />;
  }
}

/** What stands inside the calendar's content-sized buttons, with the classes week-calendar writes: it sets their height. */
function calendarContent(content: NonNullable<SizeSample["content"]>) {
  if (content === "date") return <><CalendarDays className="size-4" aria-hidden="true" /><span className="hidden sm:inline">Datums</span></>;
  if (content === "day") return <><span className="text-base font-bold">Sv</span><span className="text-xs text-slate-400">13. dec</span></>;
  if (content === "chip") return <><span className="block font-bold">Treniņš</span><span className="block">12:00</span></>;
  return (
    <>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-200" />
      <span className="min-w-0">
        <span className="block text-sm font-bold">Treniņš</span>
        <span className="mt-0.5 block text-xs text-slate-500">12:00</span>
      </span>
    </>
  );
}

/** Some of the real controls are pinned to a corner of what holds them; here they stand in their tile. Pinning does
 *  not change their height. */
const IN_PLACE = { position: "static", translate: "none" } as const;

/** The sample itself: the shared component, or a bare element with the class string of the real one. */
function control(sample: SizeSample): ReactNode {
  if (sample.beside) {
    return (
      <div className="flex gap-2">
        {sample.beside === "button" ? <button type="button" className={QUIET_BUTTON}>Atcelt</button> : <a href="#izmeri" className={QUIET_LINK}>Atcelt</a>}
        <span className="contents" data-measured>{control({ ...sample, beside: undefined })}</span>
      </div>
    );
  }
  if (sample.render) return component(sample);
  const Icon = sample.icon && ICONS[sample.icon];
  const content = sample.content ? calendarContent(sample.content) : Icon ? <Icon className="size-4" aria-hidden="true" /> : sample.text;
  const name = Icon ? sample.place : undefined;
  if (sample.kind === "input") return <input type="text" aria-label={sample.place} readOnly value={sample.text} className={sample.className} />;
  if (sample.kind === "select") return <select aria-label={sample.place} defaultValue={sample.text} className={sample.className}><option>{sample.text}</option></select>;
  if (sample.kind === "file") return <input type="file" aria-label={sample.place} className={sample.className} />;
  if (sample.kind === "button") return <button type="button" aria-label={name} className={sample.className} style={IN_PLACE}>{content}</button>;
  if (sample.as === "label") return <label className={sample.className} style={IN_PLACE}>{content}</label>;
  return <a href="#izmeri" aria-label={name} className={sample.className}>{content}</a>;
}

/** A document of its own, without the admin's main column (and, for the public site, without the admin theme), so their
 *  rules do not resize what is in it. As wide as the window, so the screen-width classes act as on a real page. */
function Frame({ title, className, children }: { title: string; className: string; children: ReactNode }) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState({ window: 0, width: 0, height: 0 });
  const host = useRef<HTMLDivElement>(null);
  const content = useCallback((node: HTMLDivElement | null) => {
    const box = host.current;
    if (!node || !box) return;
    const read = () => setSize({ window: window.innerWidth, width: box.clientWidth, height: Math.ceil(node.getBoundingClientRect().height) });
    const observer = new ResizeObserver(read);
    observer.observe(box);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // The frame can finish loading before React is attached to it, so it is looked at at once, and again on `load`.
  const frame = useCallback((iframe: HTMLIFrameElement | null) => {
    if (!iframe) return;
    const prepare = () => {
      const inner = iframe.contentDocument;
      if (!inner || inner.URL !== "about:srcdoc" || inner.readyState !== "complete") return;
      if (!inner.body.dataset.ready) {
        inner.body.dataset.ready = "yes";
        inner.documentElement.className = document.documentElement.className;
        inner.documentElement.style.overflow = "hidden";
        inner.body.className = document.body.className;
        inner.body.style.margin = "0";
        inner.body.style.background = "transparent";
        inner.body.style.minHeight = "0";
        for (const sheet of document.querySelectorAll('link[rel="stylesheet"], style')) inner.head.append(sheet.cloneNode(true));
      }
      setBody(inner.body);
    };
    prepare();
    iframe.addEventListener("load", prepare);
    return () => iframe.removeEventListener("load", prepare);
  }, []);
  return (
    <div ref={host} className={`overflow-hidden ${className}`}>
      <iframe
        ref={frame}
        title={title}
        srcDoc="<!DOCTYPE html><html><head></head><body></body></html>"
        className="block max-w-none border-0"
        style={{ width: size.window || "100%", height: size.height }}
      />
      {body && createPortal(<div ref={content} style={{ width: size.width || undefined }}>{children}</div>, body)}
    </div>
  );
}

function Tile({ sample, dark }: { sample: SizeSample; dark: boolean }) {
  const [height, setHeight] = useState<number | null>(null);
  const selector = sample.beside ? "[data-measured] > *" : (sample.render && MEASURED[sample.render]) || "input, select, button, a, label, [role=button]";
  const measure = useCallback((root: HTMLDivElement | null) => {
    const element = root?.querySelector(selector);
    if (!element) return;
    const observer = new ResizeObserver(() => setHeight(Math.round(element.getBoundingClientRect().height * TENTHS) / TENTHS));
    observer.observe(element, { box: "border-box" });
    return () => observer.disconnect();
  }, [selector]);

  const context = sample.context ? CONTEXT_CLASS[sample.context] : "";
  // Fields fill their tile, so it is given a width; a field with a width of its own keeps it.
  const isField = sample.kind === "input" || (sample.kind === "select" && !sample.render) || sample.kind === "file" || sample.render === "date" || sample.render === "search";
  const box = (
    <div ref={measure} className={`flex min-w-0 items-start overflow-hidden ${dark ? "whitespace-nowrap" : ""} ${isField ? "w-28" : ""} ${context} ${dark && sample.light ? "bg-white p-1 text-[#142e49]" : ""}`}>
      {control(sample)}
    </div>
  );
  // A list or a field of a pop-up or of the sign-in page lies outside the admin's main column, whose rules would
  // resize it here.
  const isOutside = (sample.context === "popup" || sample.context === "login") && (sample.kind === "input" || sample.kind === "select");
  return (
    <figure title={sample.file} data-size={height ?? ""} className={`flex min-w-20 flex-col ${dark ? "max-w-56" : "max-w-40"}`} style={{ order: Math.round((height ?? 0) * TENTHS) }}>
      {isOutside ? <Frame title={sample.place} className="w-32"><div className="admin-theme bg-[#171717]">{box}</div></Frame> : box}
      <figcaption className={`mt-1 h-12 w-0 min-w-full overflow-hidden text-[11px] leading-tight ${dark ? "text-white/65" : "text-slate-400"}`}>
        <span className={`block border-t pt-0.5 text-xs font-bold ${dark ? "border-white/35 text-white" : "border-slate-200 text-club-navy"}`}>{height ?? "…"} px</span>
        {sample.place}
      </figcaption>
    </figure>
  );
}

function Row({ group, dark = false }: { group: SizeSample["group"]; dark?: boolean }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      {SIZE_SAMPLES.filter((sample) => sample.group === group).map((sample) => (
        <Tile key={`${sample.kind} ${sample.file} ${sample.place} ${sample.className}`} sample={sample} dark={dark} />
      ))}
    </div>
  );
}

export function StyleSizes() {
  return (
    <Section id="sizes" title="Izmēri">
      <p className="text-xs text-slate-400">Augstums izmērīts šajā pārlūkā un šajā loga platumā. Paraugi neko nedara.</p>
      <p className="text-xs text-slate-400">Noteikums: veidlapu, filtru un logu lauki un pogas 36 px, tabulu un sarakstu rindu pogas 28, ikonu pogas 32 — jebkura platuma ekrānā, arī telefonā. Izņēmumi: pieteikšanās, sānjosla, kalendāri un lielās izvēles spēles veidlapā.</p>
      {GROUPS.map((group) => (
        <div key={group.id} data-sizes={group.id} className="min-w-0 rounded-xl bg-white p-3 shadow-sm">
          <h3 className="mb-2 text-sm font-extrabold text-club-navy">{group.title}</h3>
          {group.id === "public"
            ? <Frame title={group.title} className="min-w-0"><div inert className="bg-[#050505] py-2 text-white"><Row group="public" dark /></div></Frame>
            : <div inert><Row group={group.id} /></div>}
        </div>
      ))}
    </Section>
  );
}
