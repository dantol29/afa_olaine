import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { CustomPageLinksProvider } from "@/components/header-custom-links";
import { SiteHeader } from "@/components/site-header";
import { SiteHero } from "@/components/site-hero";
import { isMenuItemActive, previewMenuPath } from "@/lib/site-menu";

const EXPECTED = [
  ["/", "Sākums"], ["/jaunumi", "Jaunumi"], ["/komanda", "Komanda"], ["/akademija", "Akadēmija"], ["/futzals", "Futzāls"],
  ["/speles", "Spēles"], ["/kalendars", "Kalendārs"], ["/klubs/paraugs", "Parauga lapa"], ["/kontakti", "Kontakti"],
];

function menu<Props extends object>(component: ComponentType<Props>, props: Props) {
  // The provider's children are its third argument, which its props type does not allow for.
  const provider = CustomPageLinksProvider as ComponentType<{ pages: { slug: string; title: string }[]; children?: ReactNode }>;
  const $ = load(renderToStaticMarkup(createElement(provider, { pages: [{ slug: "paraugs", title: "Parauga lapa" }] }, createElement(component, props))));
  return $('nav[aria-label="Galvenā navigācija"] a').toArray().map((link) => [$(link).attr("href"), $(link).text().trim()]);
}

test("the header and the homepage show the same menu, the club's own pages before the contacts", () => {
  assert.deepEqual(menu(SiteHeader, {}), EXPECTED);
  assert.deepEqual(menu(SiteHero, { photoUrl: null }), EXPECTED);
});

test("an entry is marked on its own address and on the pages under it, the homepage only on itself", () => {
  const marked = (path: string | null) => EXPECTED.map(([href]) => href).filter((href) => isMenuItemActive(href, path));
  assert.deepEqual(marked("/jaunumi/paraugs"), ["/jaunumi"]);
  assert.deepEqual(marked("/"), ["/"]);
  assert.deepEqual(marked("/jaunumiem"), []);
  assert.deepEqual(marked(null), []);
});

test("a preview marks the section its page will be listed in", () => {
  assert.equal(previewMenuPath("article"), "/jaunumi");
  assert.equal(previewMenuPath("event"), "/kalendars");
  // A club page's own menu entry is not there until the page is saved and published.
  assert.equal(previewMenuPath("club"), null);
});
