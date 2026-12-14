import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import type { ScheduleEvent } from "@/lib/schedule";

import { EventCard } from "./event-card";

const EVENT: ScheduleEvent = {
  id: 1, title: "Parauga turnīrs", day: "09", month: "MAI", year: "2026", rawDate: "2026-05-09", rawEndDate: null,
  startTime: "10:00", endTime: "12:00", location: "Parauga stadions", address: "Parauga iela 1, Olaine", teams: [],
  href: "/pasakumi/parauga-turnirs-1", isPast: false,
};

const render = (event: ScheduleEvent) => load(renderToStaticMarkup(createElement(EventCard, { event, borderStripe: "none" })));

test("shows the venue's address with a map link lying above the card's own link", () => {
  const $ = render(EVENT);
  const map = $('a[aria-label="Atvērt Google Maps: Parauga iela 1, Olaine"]');
  assert.equal(map.attr("href"), "https://www.google.com/maps/search/?api=1&query=Parauga%20iela%201%2C%20Olaine");
  assert.equal(map.closest("p").text().trim(), "Parauga iela 1, Olaine");
  // The title's link covers the whole card at z-20; the pin has to stand higher to take its own clicks.
  assert.match($(`a[href="${EVENT.href}"]`).attr("class") ?? "", /after:z-20/);
  assert.ok((map.attr("class") ?? "").split(" ").includes("z-30"));
});

test("a venue without an address leaves the card without the second line", () => {
  const $ = render({ ...EVENT, address: null });
  assert.equal($("a").length, 1);
  assert.equal($("p").last().text(), "Parauga stadions");
});
