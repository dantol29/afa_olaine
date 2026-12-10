import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";


import { entrySavedMessage } from "./admin-entry-texts";
import { confirmFocus } from "./admin-dialog-focus";
import { deletedHref, savedHref, savedMarkText } from "./admin-saved";
import { seasonChangeWarning } from "./admin-season-warning";
import { teamWithSport } from "./club-labels";
import { hasUnsavedLinks } from "./source-types";

// The rules behind the admin's forms: the confirmation after a save, the unsaved-row check, the warnings.

describe("the confirmation after a save", () => {
  test("a redirect carries the mark beside any query it already has", () => {
    assert.equal(savedHref("/admin/vietas"), "/admin/vietas?saglabats=1");
    assert.equal(savedHref("/admin/pretinieki?veids=2"), "/admin/pretinieki?veids=2&saglabats=1");
  });

  test("an entry without a team is saved with a warning", () => {
    assert.equal(entrySavedMessage(1), "Saglabāts.");
    assert.match(entrySavedMessage(0), /^Saglabāts\. Uzmanību: bez komandas/);
  });

  test("a form with fields is never sent through `action`, which would empty it after a refusal", () => {
    const roots = ["src/app/admin/(protected)", "src/components/admin"];
    const found = roots.flatMap((root) => (readdirSync(root, { recursive: true }) as string[])
      .filter((file) => file.endsWith(".tsx") && !file.endsWith("admin-login-view.tsx"))
      .filter((file) => readFileSync(`${root}/${file}`, "utf8").includes("action={formAction}")));
    assert.deepEqual(found, []);
  });
});

describe("warnings", () => {
  const season = { id: 2, name: "2027", emptyTeams: [] as string[] };

  test("the current season: nothing when it stays, the players' pages when it is emptied, teams without a roster", () => {
    assert.equal(seasonChangeWarning(2, season), null);
    assert.equal(seasonChangeWarning(null, null), null);
    assert.match(seasonChangeWarning(2, null)![0], /spēlētāji pazudīs/);
    assert.equal(seasonChangeWarning(1, season)!.length, 1);
    assert.match(seasonChangeWarning(1, { ...season, emptyTeams: ["U15", "U17"] })![1], /U15, U17/);
  });

  test("a source with typed but unsaved addresses", () => {
    const saved = [{ name: "calendar", url: "https://example.test/a" }];
    assert.equal(hasUnsavedLinks({}, saved), false);
    assert.equal(hasUnsavedLinks({ calendar: " https://example.test/a " }, saved), false);
    assert.equal(hasUnsavedLinks({ calendar: "https://example.test/b" }, saved), true);
    assert.equal(hasUnsavedLinks({ table: "" }, saved), false);
  });

  test("a team is named with its sport", () => {
    assert.equal(teamWithSport("1. līga", "Futzāls"), "1. līga (Futzāls)");
  });
});

describe("after a delete from a record's own card, and in the confirm window", () => {
  test("the mark of a delete says «Dzēsts.», that of a save «Saglabāts.»", () => {
    assert.equal(deletedHref("/admin/speles"), "/admin/speles?saglabats=dzests");
    assert.equal(deletedHref("/admin/cempionati/2?tab=pieteikumi"), "/admin/cempionati/2?tab=pieteikumi&saglabats=dzests");
    assert.equal(savedMarkText("dzests"), "Dzēsts.");
    assert.equal(savedMarkText("1"), "Saglabāts.");
  });

  test("Enter confirms a save, never what cannot be undone", () => {
    assert.equal(confirmFocus({}), "confirm");
    assert.equal(confirmFocus({ danger: true }), "cancel");
    assert.equal(confirmFocus({ irreversible: "Atgriezt nevarēs." }), "cancel");
    assert.equal(confirmFocus({ discards: true }), "cancel");
  });
});
