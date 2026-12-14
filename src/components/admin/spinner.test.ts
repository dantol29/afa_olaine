import assert from "node:assert/strict";
import { test } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SaveButton } from "./save-button";
import { Busy } from "./spinner";

test("the spinner is hidden from a screen reader, keeps the text and stands still when less motion is asked for", () => {
  const html = renderToStaticMarkup(createElement(Busy, null, "Saglabā…"));
  assert.match(html, /aria-hidden="true"/);
  assert.match(html, /animate-spin/);
  assert.match(html, /motion-reduce:animate-none/);
  assert.match(html, /Saglabā…/);
});

test("the save button of a form shows it only while sending", () => {
  const button = (pending: boolean) => renderToStaticMarkup(createElement(SaveButton, { label: "Saglabāt", pending }));
  assert.match(button(true), /animate-spin/);
  assert.doesNotMatch(button(false), /animate-spin/);
});
