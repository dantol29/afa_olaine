import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { GALLERY_FILES_FIELD, GALLERY_LIST_FIELD, galleryListText } from "./gallery-list";
import { takePreviewFiles, withPreviewFiles } from "./page-preview";
import { previewLinkAction } from "./preview-links";

const saved = { title: "T", image: "/uploads/a.jpg", gallery: [{ src: "/uploads/g.jpg", alt: "A", caption: "B" }] };
const addressOf = (file: File) => `blob:${file.name}`;

describe("«Priekšskatīt»: chosen files", () => {
  const savedRows = [{ id: 4, src: "/uploads/g.jpg", alt: "A" }];

  test("the gallery follows the list: chosen photos where the list puts them, saved ones with the list's captions; files stay in the browser", () => {
    const data = new FormData();
    data.set("title", "T");
    data.set("image", new File(["x"], "cover.png"));
    data.set(GALLERY_LIST_FIELD, galleryListText({ base: [4], items: [{ new: 0, caption: "Jauns" }, { row: 4, caption: "C" }, { new: 1, caption: "" }] }));
    data.append(GALLERY_FILES_FIELD, new File(["x"], "one.png"));
    data.append(GALLERY_FILES_FIELD, new File(["x"], "two.png"));
    const shown = withPreviewFiles(saved, takePreviewFiles(data, "image", addressOf), savedRows);
    assert.equal(shown.image, "blob:cover.png");
    assert.deepEqual(shown.gallery, [
      { src: "blob:one.png", alt: "", caption: "Jauns" }, { src: "/uploads/g.jpg", alt: "A", caption: "C" }, { src: "blob:two.png", alt: "", caption: "" },
    ]);
    assert.deepEqual([...data.keys()], ["title", GALLERY_LIST_FIELD], "the list still goes to the server, which checks it");
  });

  test("an empty file input and an unchanged list keep the saved photos", () => {
    const data = new FormData();
    data.set("image", new File([], ""));
    data.set(GALLERY_LIST_FIELD, galleryListText({ base: [4], items: [{ row: 4, caption: "B" }] }));
    data.append(GALLERY_FILES_FIELD, new File([], ""));
    const shown = withPreviewFiles(saved, takePreviewFiles(data, "image", () => assert.fail("no file to show")), savedRows);
    assert.deepEqual(shown, saved);
  });
});

describe("«Priekšskatīt»: a click on a link", () => {
  const plain = { ctrlKey: false, metaKey: false, shiftKey: false };

  test("another page opens in a new tab", () => {
    for (const href of ["/kontakti", "https://www.google.com/maps", "/jaunumi/a-1#x"]) assert.equal(previewLinkAction(href, plain), "tab", href);
  });

  test("a jump inside the page, mail, phone and a click already meant for a new tab stay the browser's", () => {
    for (const href of ["#top", "mailto:a@example.com", "tel:+37100000000"]) assert.equal(previewLinkAction(href, plain), "browser", href);
    assert.equal(previewLinkAction("/kontakti", { ...plain, metaKey: true }), "browser");
  });
});
