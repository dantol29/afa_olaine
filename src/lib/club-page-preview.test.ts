import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parsePreviewInput } from "@/lib/admin-input/club-pages";

import { readPreviewDraft } from "./club-page-preview";

const saved = [
  { src: "/uploads/pages/a.jpg", alt: "A", caption: "Pirmais" },
  { src: "/uploads/pages/b.jpg", alt: "B", caption: "Otrais" },
];

describe("«Priekšskatīt» of a club page", () => {
  test("takes the form as it is: typed texts, a removed photo left out, a chosen file under a temporary address", () => {
    const data = new FormData();
    data.set("title", " Nometne ");
    data.set("description", "Vasaras nometne");
    data.set("body", "<p>Teksts</p>");
    data.set("actionButtons", "[]");
    data.set("imageLayout", "sidebar");
    data.set("imageCaption:/uploads/pages/a.jpg", "Jauns paraksts");
    data.set("removeImages", "/uploads/pages/b.jpg");
    data.append("images", new File(["x"], "c.png"));
    data.append("newImageCaption", "Trešais");
    data.append("newImageAlt", "C");
    const draft = readPreviewDraft(data, saved, (file) => `blob:${file.name}`);
    assert.equal(draft.title, "Nometne");
    assert.equal(draft.layout, "sidebar");
    assert.deepEqual(draft.photos, [
      { src: "/uploads/pages/a.jpg", alt: "A", caption: "Jauns paraksts" }, { src: "blob:c.png", alt: "C", caption: "Trešais" },
    ]);
    assert.deepEqual(draft.temporary, ["blob:c.png"]);
  });

  test("an empty file input adds no photo; an empty title has a stand-in", () => {
    const data = new FormData();
    data.append("images", new File([], ""));
    const draft = readPreviewDraft(data, [], () => assert.fail("no file to show"));
    assert.deepEqual([draft.title, draft.photos], ["Virsraksts", []]);
  });

  test("cleans the text as the public page does and names a button a save would refuse", () => {
    const { bodyHtml, actions, problems } = parsePreviewInput(
      '<p onclick="x()">Sveiki</p><script>alert(1)</script>',
      JSON.stringify([{ label: "Pieteikties", href: "/kontakti" }, { label: "Slikta", href: "javascript:alert(1)" }]),
    );
    assert.equal(bodyHtml, "<p>Sveiki</p>");
    assert.deepEqual(actions.map((action) => action.label), ["Pieteikties"]);
    assert.match(problems[0], /^2\. poga nav parādīta/);
  });
});
