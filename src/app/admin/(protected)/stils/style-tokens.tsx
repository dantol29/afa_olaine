"use client";

import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Bold, CalendarDays, CalendarPlus, Camera, Check, ChevronDown,
  ChevronLeft, ChevronRight, CircleHelp, CircleUserRound, Clock, Copy, DatabaseBackup, Expand, FileText, Goal,
  Handshake, Heading2, Heading3, History, House, ImagePlus, Images, Inbox, Italic, Lightbulb, Link2, List, ListOrdered, LogOut,
  Mail, MapPin, Medal, Menu, Minus, Newspaper, Palette, Phone, Pilcrow, Play, Plus, Quote, Redo2, RefreshCw, RemoveFormatting,
  Search, Send, Settings, Shield, Swords, Table2, Trash2, TriangleAlert, Trophy, Underline, Undo2, UserRound,
  UserRoundCog, Users, UsersRound, Volleyball, X,
} from "lucide-react";
import {
  ADMIN_BACKGROUNDS, ADMIN_BORDERS, ADMIN_TEXTS, ADMIN_VARIABLES, FONT_WEIGHTS, ROOT_VARIABLES, SPACING_STEPS, TEXT_SIZES,
} from "./coverage";
import { Section, Specimen } from "./section";

const ICONS = {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Bold, CalendarDays, CalendarPlus, Camera, Check, ChevronDown,
  ChevronLeft, ChevronRight, CircleHelp, CircleUserRound, Clock, Copy, DatabaseBackup, Expand, FileText, Goal,
  Handshake, Heading2, Heading3, History, House, ImagePlus, Images, Inbox, Italic, Lightbulb, Link2, List, ListOrdered, LogOut,
  Mail, MapPin, Medal, Menu, Minus, Newspaper, Palette, Phone, Pilcrow, Play, Plus, Quote, Redo2, RefreshCw, RemoveFormatting,
  Search, Send, Settings, Shield, Swords, Table2, Trash2, TriangleAlert, Trophy, Underline, Undo2, UserRound,
  UserRoundCog, Users, UsersRound, Volleyball, X,
};

/** Swatches of CSS variables with the values the browser reads from globals.css: on the root (the site) or in the
 *  admin. They are written into the list once it is on the page, as they exist only there. */
function Variables({ selector, names }: { selector: string; names: readonly string[] }) {
  const fill = (list: HTMLUListElement | null) => {
    const element = document.querySelector(selector);
    if (!list || !element) return;
    const style = getComputedStyle(element);
    for (const item of list.querySelectorAll<HTMLElement>("[data-variable]")) {
      const value = style.getPropertyValue(item.dataset.variable ?? "").trim();
      const [swatch, , text] = item.querySelectorAll("span");
      swatch.style.background = value;
      text.textContent = value;
    }
  };
  return (
    <ul ref={fill} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {names.map((name) => (
        <li key={name} data-variable={name} className="min-w-0 text-xs text-slate-400">
          <span className="mb-1 block h-10 border border-slate-200" />
          <span className="block break-all text-club-navy">{name}</span>
          <span className="block break-all" />
        </li>
      ))}
    </ul>
  );
}

export function StyleTokens() {
  return (
    <>
      <Section id="colors" title="Krāsas">
        <Specimen name="Publiskā daļa" source="src/app/globals.css — :root (color-scheme: dark; gaišajā datuma izvēles logā — light)"><Variables selector=":root" names={ROOT_VARIABLES} /></Specimen>
        <Specimen name="Admin (tumšā tēma)" source="src/app/globals.css — .admin-theme"><Variables selector=".admin-theme" names={ADMIN_VARIABLES} /></Specimen>
        <Specimen name="Admin pārkrāsotās klases" source="src/app/globals.css — .admin-theme .bg-…, .text-…, .border-…">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ADMIN_BACKGROUNDS.map((name) => <li key={name} className={`border border-slate-200 p-3 text-xs break-all ${name}`}>{name}</li>)}
            {ADMIN_TEXTS.map((name) => <li key={name} className={`border border-slate-200 p-3 text-xs break-all ${name}`}>{name}</li>)}
            {ADMIN_BORDERS.map((name) => <li key={name} className={`border p-3 text-xs break-all ${name}`}>{name}</li>)}
          </ul>
        </Specimen>
      </Section>

      <Section id="type" title="Fonti un burtu izmēri">
        <Specimen name="Virsrakstu fonts: Oswald" source="src/app/layout.tsx — font-heading"><p className="font-heading text-3xl font-semibold uppercase">AFA Olaine — āčēģīķļņšūž 0123</p></Specimen>
        <Specimen name="Teksta fonts: Titillium Web" source="src/app/layout.tsx — font-sans"><p className="font-sans text-xl">AFA Olaine — āčēģīķļņšūž 0123</p></Specimen>
        <Specimen name="Biezumi" source="Tailwind font-*">
          {FONT_WEIGHTS.map((weight) => <p key={weight} className={`text-base ${weight}`}>{weight} — Spēļu kalendārs</p>)}
        </Specimen>
        <Specimen name="Izmēri" source="Tailwind text-*">
          {TEXT_SIZES.map((size) => <p key={size} className={`whitespace-nowrap leading-tight ${size}`}>{size} Olaine</p>)}
        </Specimen>
      </Section>

      <Section id="spacing" title="Atstarpes un atdalītāji">
        <Specimen name="Atstarpju soļi (1 = 0,25 rem)" source="Tailwind p-*, m-*, gap-*">
          <ul className="flex flex-col gap-1">
            {SPACING_STEPS.map((step) => (
              <li key={step} className="flex items-center gap-3 text-xs text-slate-400">
                <span className="w-10 shrink-0">{step}</span>
                <span className="h-3 bg-club-red" style={{ width: `calc(var(--spacing) * ${step})` }} />
              </li>
            ))}
          </ul>
        </Specimen>
        <Specimen name="Atdalītāji" source="admin lapu border-* klases">
          <p className="border-b border-slate-200 py-2 text-sm">border-b border-slate-200 — tabulas galva, cilnes</p>
          <p className="border-b border-slate-100 py-2 text-sm">border-b border-slate-100 — tabulas rindas</p>
          <p className="border-b border-white/15 py-2 text-sm">border-b border-white/15 — izvēlne</p>
        </Specimen>
      </Section>

      <Section id="icons" title="Ikonas">
        <Specimen name="Lietotās ikonas" source="lucide-react">
          <ul className="grid grid-cols-3 gap-4 sm:grid-cols-6">
            {Object.entries(ICONS).map(([name, Icon]) => (
              <li key={name} className="flex min-w-0 flex-col items-center gap-1 text-center text-xs break-all text-slate-400">
                <Icon className="size-5 text-club-navy" aria-hidden="true" />{name}
              </li>
            ))}
          </ul>
        </Specimen>
      </Section>
    </>
  );
}
