import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import type { ScheduleEvent, ScheduleFilterTeam } from "@/lib/schedule";
import { PublicCalendar } from "./public-calendar";

// /kalendars offers the chosen team's calendar subscription, only for a team that its filter lists.

const active: ScheduleFilterTeam = { id: 7, name: "U15", sort: 1, sport: "Futbols", isActive: true };
const inactive: ScheduleFilterTeam = { id: 8, name: "U17", sort: 2, sport: "Futbols", isActive: false };

const event: ScheduleEvent = {
  id: 1, title: "Parauga turnīrs", day: "12", month: "DEC.", year: "2026", rawDate: "2026-12-12", rawEndDate: null,
  startTime: "10:00", endTime: "12:00", location: "Parauga stadions", address: null, teams: [active, inactive], href: null, isPast: false,
};

function page(initialTeam: string | null) {
  const calendar = createElement(PublicCalendar, {
    entries: [{ kind: "event", key: "event-1", event }],
    teams: [active, inactive],
    teamOptions: [active],
    year: 2026,
    months: [{ month: "2026-12", teamIds: [active.id] }],
    initialMonth: null,
    todayKey: "2026-12-10",
    initialTeam,
    initialDate: null,
    eventBorderStripe: "none",
    siteUrl: "https://example.lv",
  });
  // The page asks the router for another year's games; a server render only needs one to be there.
  return load(renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as AppRouterInstance }, calendar)));
}

test("a chosen team gets its calendar subscription, with no word about trainings", () => {
  const $ = page("7");
  const link = $("a").filter((_, a) => $(a).text() === "Pievienot kalendāram");
  assert.equal(link.attr("href"), "webcal://example.lv/kalendars/komanda/7.ics");
  assert.equal($("button").filter((_, button) => $(button).text() === "Kopēt saiti").length, 1);
  const box = link.parent().parent();
  assert.equal(box.children("h2").text(), "U15 kalendārs");
  assert.equal(box.children("p").first().text(), "Spēles un pasākumi tavā telefona kalendārā. Izmaiņas parādās pašas.");
  assert.doesNotMatch($.text(), /treniņ/i);
});

test("no team, an unknown id or a team outside the list gets no subscription", () => {
  for (const initialTeam of [null, "999", "8"]) {
    assert.doesNotMatch(page(initialTeam).html(), /webcal:|Kopēt saiti/, String(initialTeam));
  }
});
