import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { load } from "cheerio";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { type LabelNode, labelWords } from "./form-changes";
import { HelpTip } from "./help-tip";

// A field's name in "Kas mainīsies" is read from its label. There is no DOM here: the markup of the forms, with the
// real «?», is parsed and walked the way the browser's nodes are.

type Parsed = { nodeType: number; data?: string; name?: string; childNodes?: Parsed[] };

const asLabel = (node: Parsed): LabelNode => ({
  nodeType: node.nodeType, nodeValue: node.data ?? null, tagName: node.name, childNodes: node.childNodes?.map(asLabel),
});

const nameOf = (...children: ReactNode[]) => {
  const $ = load(renderToStaticMarkup(h("label", null, ...children)), null, false);
  return labelWords(asLabel($("label")[0] as unknown as Parsed));
};

/** As the forms write it: the «?» kept on one line with the last word. */
const tip = (word: string) => h("span", { className: "whitespace-nowrap" }, `${word} `, h(HelpTip, { topic: "game.notes", label: word }));

describe("a field's name from its label", () => {
  test("the word that holds the «?» belongs to the name", () => {
    assert.equal(nameOf(tip("Kārta"), h("input")), "Kārta");
    assert.equal(nameOf("Piezīme (nav ", tip("obligāts)"), h("textarea")), "Piezīme (nav obligāts)");
  });

  test("what follows the field and what is inside it is not the name", () => {
    const options = h("select", null, h("option", null, "Aktīvs"));
    assert.equal(nameOf(tip("Statuss"), options, h("span", null, "Paskaidrojums zem lauka")), "Statuss");
    assert.equal(nameOf("Lapas ", tip("saite"), h("div", null, h("span", null, "/klubs/"), h("input"))), "Lapas saite");
  });

  test("a tick box is named by the words after it", () => {
    assert.equal(nameOf(h("input", { type: "checkbox" }), " ", h("span", null, "Rādīt ", tip("mājaslapā"))), "Rādīt mājaslapā");
  });
});
