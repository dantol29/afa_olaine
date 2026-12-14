import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import type { EventPage } from "@/lib/event-page-server";

import { EventView } from "./event-view";

const EVENT: EventPage = {
  id: 1, title: "Parauga turnīrs", date: "2026-05-09", endDate: null, startTime: "10:00", endTime: "12:00",
  venueId: 1, location: "Parauga stadions", address: null, description: null, image: null, gallery: [], teams: [],
};

test("an event's breadcrumb leads to the calendar, where events are listed", () => {
  const $ = load(renderToStaticMarkup(createElement(EventView, { event: EVENT, descriptionHtml: null })));
  const links = $('nav[aria-label="Atpakaļceļš"] a').toArray().map((link) => [$(link).attr("href"), $(link).text()]);
  assert.deepEqual(links, [["/", ""], ["/kalendars", "Kalendārs"]]);
});
