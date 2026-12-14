import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  checkGalleryRows, composeGallery, cropItem, describeGalleryChange, formatMegabytes, galleryListText, isOverUploadBudget, itemsForCopy,
  MAX_GALLERY_CAPTION_LENGTH, parseGalleryList, STALE_GALLERY_TEXT, uncropItem, UPLOAD_BUDGET_BYTES,
} from "./gallery-list";

// The one model of a news or event gallery: the ordered list the form sends, read the same way by the save, the
// preview and the confirmation window.

const MB = 1024 * 1024;

describe("parseGalleryList", () => {
  test("reads saved rows and new files in order; a caption is trimmed and an empty one is none", () => {
    const raw = galleryListText({ base: [7, 3], items: [{ row: 3, caption: "  Komanda " }, { new: 0, caption: "" }, { row: 7, caption: "" }] });
    assert.deepEqual(parseGalleryList(raw, 1), {
      base: [3, 7],
      items: [{ kind: "row", rowId: 3, caption: "Komanda" }, { kind: "new", fileIndex: 0, caption: null }, { kind: "row", rowId: 7, caption: null }],
    });
  });

  test("a missing field (a tab opened before the update) is refused, not read as an empty gallery", () => {
    assert.ok("error" in parseGalleryList(null, 0));
    assert.ok("error" in parseGalleryList("", 0));
  });

  test("an empty list is an empty gallery; a record with none and none now is written \"[]\", which a form reads as an empty field", () => {
    assert.deepEqual(parseGalleryList(galleryListText({ base: [4], items: [] }), 0), { base: [4], items: [] });
    assert.equal(galleryListText({ base: [], items: [] }), "[]");
    assert.deepEqual(parseGalleryList("[]", 0), { base: [], items: [] });
  });

  test("malformed lists are refused", () => {
    const refused = (raw: string, files = 0) => assert.ok("error" in parseGalleryList(raw, files), raw);
    refused("nav json");
    refused("[1]");
    refused(JSON.stringify({ base: [], items: [{ row: 1.5, caption: "" }] }));
    refused(JSON.stringify({ base: [], items: [{ row: -1, caption: "" }] }));
    refused(JSON.stringify({ base: ["1"], items: [] }));
    refused(JSON.stringify({ base: [], items: [{ caption: "" }] }));
    refused(JSON.stringify({ base: [], items: [{ row: 1, new: 0, caption: "" }] }), 1);
    refused(JSON.stringify({ base: [], items: [{ row: 1, caption: 5 }] }));
  });

  test("the same saved row twice is refused", () => {
    assert.ok("error" in parseGalleryList(galleryListText({ base: [1], items: [{ row: 1, caption: "" }, { row: 1, caption: "" }] }), 0));
  });

  test("each sent file is in the list exactly once, in the order sent", () => {
    const list = (items: { new: number; caption: string }[]) => galleryListText({ base: [], items });
    assert.ok(!("error" in parseGalleryList(list([{ new: 0, caption: "" }, { new: 1, caption: "" }]), 2)));
    assert.ok("error" in parseGalleryList(list([{ new: 0, caption: "" }]), 2), "a file not in the list");
    assert.ok("error" in parseGalleryList(list([{ new: 0, caption: "" }, { new: 0, caption: "" }]), 2), "a file twice");
    assert.ok("error" in parseGalleryList(list([{ new: 1, caption: "" }, { new: 0, caption: "" }]), 2), "files out of order");
    assert.ok("error" in parseGalleryList(list([{ new: 0, caption: "" }]), 0), "no such file");
  });

  test("the preview sends no files: their count is not checked there", () => {
    assert.ok(!("error" in parseGalleryList(galleryListText({ base: [], items: [{ new: 0, caption: "" }, { new: 1, caption: "" }] }), null)));
  });

  test("a caption longer than the limit is refused", () => {
    const at = (length: number) => parseGalleryList(galleryListText({ base: [], items: [{ new: 0, caption: "a".repeat(length) }] }), 1);
    assert.ok(!("error" in at(MAX_GALLERY_CAPTION_LENGTH)));
    assert.ok("error" in at(MAX_GALLERY_CAPTION_LENGTH + 1));
  });
});

describe("checkGalleryRows", () => {
  const list = (base: number[], rows: number[]) => ({ base, items: rows.map((rowId) => ({ kind: "row" as const, rowId, caption: null })) });

  test("the rows the form opened with, kept, dropped or moved: no problem", () => {
    assert.equal(checkGalleryRows(list([1, 2, 3], [3, 1]), [1, 2, 3]), null);
  });

  test("the gallery saved meanwhile in another tab (other rows now): refused, whatever the form keeps", () => {
    assert.equal(checkGalleryRows(list([1, 2], [1, 2]), [1, 2, 9]), STALE_GALLERY_TEXT);
    assert.equal(checkGalleryRows(list([1, 2], [1]), [1]), STALE_GALLERY_TEXT);
  });

  test("a row of another record is refused", () => {
    assert.notEqual(checkGalleryRows(list([1], [1, 5]), [1]), null);
    // A copy of an event is a new record: the original's rows are not its own.
    assert.notEqual(checkGalleryRows(list([], [5]), []), null);
  });
});

describe("composeGallery", () => {
  const rows = [{ id: 1, src: "/a.jpg", alt: "Alt A" }, { id: 2, src: "/b.jpg", alt: null }];

  test("the shown gallery follows the list: saved rows keep their alt, new photos take the given addresses", () => {
    const shown = composeGallery({
      base: [1, 2],
      items: [{ kind: "new", fileIndex: 0, caption: "Jauns" }, { kind: "row", rowId: 2, caption: "B" }, { kind: "row", rowId: 1, caption: null }],
    }, rows, ["blob:x"]);
    assert.deepEqual(shown, [
      { src: "blob:x", alt: "", caption: "Jauns" }, { src: "/b.jpg", alt: "", caption: "B" }, { src: "/a.jpg", alt: "Alt A", caption: "" },
    ]);
  });

  test("a row that is not the record's and a new photo without an address are left out", () => {
    assert.deepEqual(composeGallery({ base: [], items: [{ kind: "row", rowId: 9, caption: null }, { kind: "new", fileIndex: 0, caption: null }] }, rows, []), []);
  });
});

describe("describeGalleryChange", () => {
  const opened = [{ rowId: 1, caption: "A" }, { rowId: 2, caption: "" }, { rowId: 3, caption: "" }];

  test("names what changes", () => {
    assert.equal(describeGalleryChange(opened, [
      { rowId: 2, caption: "B" }, { rowId: 1, caption: "A" }, { rowId: null, caption: "" },
    ]), "3 foto: 1 jauns, 1 noņemts, secība mainīta, 1 apraksts mainīts");
    assert.equal(describeGalleryChange(opened, [...opened, { rowId: null, caption: "" }, { rowId: null, caption: "x" }]), "5 foto: 2 jauni");
    assert.equal(describeGalleryChange(opened, opened), "3 foto");
  });

  test("an emptied gallery", () => {
    assert.equal(describeGalleryChange(opened, []), "galerija būs tukša: 3 noņemti");
  });
});

describe("the size of one save", () => {
  test("a 4 MB cover with 1.5 MB of new photos does not fit; the budget leaves room under the 6 MB request limit", () => {
    assert.ok(UPLOAD_BUDGET_BYTES <= 5 * MB);
    assert.equal(isOverUploadBudget([4 * MB, 1 * MB]), false);
    assert.equal(isOverUploadBudget([4 * MB, 1.5 * MB]), true);
  });

  test("megabytes as the admin reads them", () => {
    assert.equal(formatMegabytes(1.2 * MB), "1,2 MB");
    assert.equal(formatMegabytes(5 * MB), "5 MB");
    assert.equal(formatMegabytes(20 * 1024), "0,1 MB");
  });
});

const file = (name: string) => new File([name], name);
const savedItem = { key: "row-7", rowId: 7, src: "/uploads/a.jpg", caption: "Komanda", removed: false, file: null, original: null, replaced: null };

test("«Izgriezt» on a saved photo: a new photo in its place and with its caption, which can be taken back", () => {
  const original = file("a.jpg");
  const cropped = cropItem(savedItem, { file: file("cut.jpg"), src: "blob:cut", original });
  assert.deepEqual(
    [cropped.key, cropped.rowId, cropped.caption, cropped.src, cropped.file?.name, cropped.original, cropped.replaced],
    ["row-7", null, "Komanda", "blob:cut", "cut.jpg", original, { rowId: 7, src: "/uploads/a.jpg" }],
  );
  // Cut again: still the same saved photo behind it.
  const again = cropItem(cropped, { file: file("cut2.jpg"), src: "blob:cut2", original });
  assert.deepEqual(again.replaced, { rowId: 7, src: "/uploads/a.jpg" });
  assert.deepEqual(uncropItem({ ...again, caption: "Cits" }), { ...savedItem, caption: "Cits" });
});

test("«Izgriezt» on a photo not saved yet keeps the chosen original to cut again from", () => {
  const original = file("phone.jpg");
  const chosen = { key: "blob:1", rowId: null, src: "blob:1", caption: "", removed: false, file: file("phone.jpg"), original, replaced: null };
  const cropped = cropItem(chosen, { file: file("cut.jpg"), src: "blob:2", original });
  assert.deepEqual([cropped.rowId, cropped.replaced, cropped.original], [null, null, original]);
  assert.equal(uncropItem(cropped), cropped);
});

test("«Kopēt»: the copy takes the photos chosen and not saved yet, with their captions, and none of the saved rows", () => {
  const original = file("phone.jpg");
  const chosen = { key: "blob:1", rowId: null, src: "blob:1", caption: "Jauns", removed: false, file: file("phone.jpg"), original, replaced: null };
  const cut = cropItem({ ...savedItem, key: "row-8", rowId: 8 }, { file: file("cut.jpg"), src: "blob:cut", original: file("b.jpg") });
  const removed = { ...savedItem, key: "row-9", rowId: 9, removed: true };
  const copied = itemsForCopy([savedItem, chosen, removed, cut]);
  assert.deepEqual(copied.map((item) => [item.key, item.rowId, item.replaced, item.caption, item.file?.name]), [
    ["blob:1", null, null, "Jauns", "phone.jpg"],
    // A cut of the original's photo is a new file of its own; the saved row behind it stays with the original.
    ["row-8", null, null, "Komanda", "cut.jpg"],
  ]);
});
