import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { HELP_TEXTS, type HelpKey } from "@/lib/admin-help-texts";
import { HelpText, HelpTip } from "./help-tip";

const render = (text: string) => load(renderToStaticMarkup(createElement(HelpText, { text })), null, false);

test("every help text is drawn whole, with no markup left in it", () => {
  const keys = Object.keys(HELP_TEXTS) as HelpKey[];
  assert.equal(keys.length, 202);
  for (const key of keys) {
    const text: string = HELP_TEXTS[key];
    const $ = render(text);
    const shown = $("p, li").map((_, element) => $(element).text()).get().join(" ");
    const written = text.replace(/\*\*|`/g, "").replace(/^- /gm, "").split("\n").filter(Boolean).join(" ");
    assert.equal(shown, written, key);
    assert.equal($("li").length, text.split("\n").filter((line) => line.startsWith("- ")).length, key);
  }
});

test("paragraphs, lists, bold and monospace become their elements", () => {
  const $ = render("Ievads:\n- **viens** — `?a=<n>`;\n- divi.\n\nBeigas.");
  assert.deepEqual($("div").children().map((_, element) => element.tagName).get(), ["p", "ul", "p"]);
  assert.equal($("li").length, 2);
  assert.equal($("strong").text(), "viens");
  assert.equal($("code").text(), "?a=<n>");
});

// A <button> would be taken by a surrounding <label> as its control (see the component).
test("the «?» is a closed, focusable button that is not a form element", () => {
  const key = Object.keys(HELP_TEXTS)[0] as HelpKey;
  const $ = load(renderToStaticMarkup(createElement(HelpTip, { topic: key, label: "Vieta" })), null, false);
  const trigger = $("[role=button]");
  assert.equal($("button, input").length, 0);
  assert.equal(trigger.prop("tagName"), "SPAN");
  assert.equal(trigger.attr("tabindex"), "0");
  assert.equal(trigger.attr("aria-expanded"), "false");
  assert.equal(trigger.attr("aria-label"), "Paskaidrojums: Vieta");
});
