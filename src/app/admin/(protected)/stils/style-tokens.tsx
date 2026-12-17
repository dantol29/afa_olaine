"use client";

import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Bold, CalendarDays, CalendarPlus, Camera, ChartColumn, Check, ChevronDown,
  ChevronLeft, ChevronRight, CircleHelp, CircleSlash, CircleUserRound, Clock, Copy, DatabaseBackup, Expand, ExternalLink, FileText, Goal,
  Handshake, Heading2, Heading3, History, House, ImagePlus, Images, Inbox, Italic, Lightbulb, Link2, List, ListOrdered, LogOut,
  Mail, MapPin, Medal, Menu, Minus, Newspaper, Palette, Phone, Pilcrow, Play, Plus, Quote, Redo2, RefreshCw, RemoveFormatting,
  Search, Send, Settings, Shield, Swords, Table2, Trash2, TriangleAlert, Trophy, Underline, Undo2, UserRound,
  UserRoundCog, Users, UsersRound, Volleyball, X,
} from "lucide-react";
import { CONTROL_SIZES, DISPLAY_SIZES } from "@/lib/sizes";

import { COLOUR_GROUPS } from "./colour-names";
import { FONT_WEIGHTS } from "./coverage";
import { Section, Specimen } from "./section";

const ICONS = {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Bold, CalendarDays, CalendarPlus, Camera, ChartColumn, Check, ChevronDown,
  ChevronLeft, ChevronRight, CircleHelp, CircleSlash, CircleUserRound, Clock, Copy, DatabaseBackup, Expand, ExternalLink, FileText, Goal,
  Handshake, Heading2, Heading3, History, House, ImagePlus, Images, Inbox, Italic, Lightbulb, Link2, List, ListOrdered, LogOut,
  Mail, MapPin, Medal, Menu, Minus, Newspaper, Palette, Phone, Pilcrow, Play, Plus, Quote, Redo2, RefreshCw, RemoveFormatting,
  Search, Send, Settings, Shield, Swords, Table2, Trash2, TriangleAlert, Trophy, Underline, Undo2, UserRound,
  UserRoundCog, Users, UsersRound, Volleyball, X,
};

/** The colour the browser really paints for a name, written under it once the list is on the page (the value only
 *  exists there). */
function hexOf(element: HTMLElement) {
  const painted = getComputedStyle(element).backgroundColor;
  const channels = painted.match(/\d+(\.\d+)?/g)?.slice(0, 3).map(Number);
  if (!/^rgba?\(/.test(painted) || !channels) return painted;
  return `#${channels.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}

export function StyleTokens() {
  return (
    <>
      <Section id="colors" title="Krāsas">
        {COLOUR_GROUPS.map((group) => (
          <Specimen key={group.title} name={group.title} source={group.note ?? "src/app/globals.css — :root; klase bg-/text-/border- + nosaukums"}>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {group.items.map(({ name, swatch, role }) => (
                <li key={name} className="min-w-0 text-xs text-fg-subtle">
                  <span ref={(element) => { if (element) element.nextElementSibling!.nextElementSibling!.textContent = hexOf(element); }} className={`mb-1 block h-10 border border-line-strong ${swatch}`} />
                  <span className="block break-all text-fg">{name}</span>
                  <span className="block break-all" />
                  <span className="block">{role}</span>
                </li>
              ))}
            </ul>
          </Specimen>
        ))}
      </Section>

      <Section id="type" title="Fonti un biezumi">
        <Specimen name="Virsrakstu fonts: Oswald" source="src/app/layout.tsx — font-heading"><p className="font-heading text-3xl font-semibold uppercase">AFA Olaine — āčēģīķļņšūž 0123</p></Specimen>
        <Specimen name="Teksta fonts: Titillium Web" source="src/app/layout.tsx — font-sans"><p className="font-sans text-xl">AFA Olaine — āčēģīķļņšūž 0123</p></Specimen>
        <Specimen name="Biezumi" source="Tailwind font-*">
          {FONT_WEIGHTS.map((weight) => <p key={weight} className={`text-base ${weight}`}>{weight} — Spēļu kalendārs</p>)}
        </Specimen>
      </Section>

      <Section id="text-sizes" title="Teksta izmēri">
        <Specimen name="Lielie teksta izmēri" source="lib/sizes.ts — klase text-display-<px>, definēta vienreiz globals.css; mazākie ir text-xs līdz text-2xl">
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {DISPLAY_SIZES.filter((size) => size <= 96).map((size) => (
              <li key={size} className="min-w-0 text-fg-subtle">
                <span className="block text-xs">text-display-{size}</span>
                <span className="block truncate font-heading leading-none text-fg" style={{ fontSize: `${size}px` }}>Aa</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-fg-subtle">Vēl: {DISPLAY_SIZES.filter((size) => size > 96).join(", ")} px (lielie cipari uz kartītēm).</p>
        </Specimen>
        <Specimen name="Pogu un lauku augstumi" source="lib/sizes.ts — h-control-<nosaukums>, min-h-control-…, size-control-…; vērtības --control-… globals.css">
          <ul className="flex flex-wrap items-end gap-4">
            {CONTROL_SIZES.map((name) => (
              <li key={name} className="text-xs text-fg-subtle">
                <span className="mb-1 block">control-{name}</span>
                <span className="flex w-24 items-center justify-center border border-line-strong bg-surface text-fg" style={{ height: `var(--control-${name})` }}>Poga</span>
              </li>
            ))}
          </ul>
        </Specimen>
      </Section>

      <Section id="spacing" title="Atdalītāji">
        <Specimen name="Atdalītāji" source="admin lapu border-* klases">
          <p className="border-b border-line-strong py-2 text-sm">border-b border-line-strong — tabulas galva, cilnes</p>
          <p className="border-b border-line py-2 text-sm">border-b border-line — tabulas rindas</p>
          <p className="border-b border-white/15 py-2 text-sm">border-b border-white/15 — izvēlne</p>
        </Specimen>
      </Section>

      <Section id="icons" title="Ikonas">
        <Specimen name="Lietotās ikonas" source="lucide-react">
          <ul className="grid grid-cols-3 gap-4 sm:grid-cols-6">
            {Object.entries(ICONS).map(([name, Icon]) => (
              <li key={name} className="flex min-w-0 flex-col items-center gap-1 text-center text-xs break-all text-fg-subtle">
                <Icon className="size-5 text-fg" aria-hidden="true" />{name}
              </li>
            ))}
          </ul>
        </Specimen>
      </Section>
    </>
  );
}
