import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { diffSnapshots, type FieldSnapshot, type FieldState } from "@/components/admin/form-changes";

import { NEW_RECORD_EFFECTS, SITE_EFFECTS, type SiteEffectKey, siteEffectLines, TABLE_EFFECTS } from "./admin-site-effects";
import { galleryListText } from "./gallery-list";

// What a record form says it changes, and what it says the site will show. There is no DOM here: reading the fields
// is checked in a browser, the comparison and the texts are checked here.

const field = (patch: Partial<FieldState>): FieldState => ({ label: "Lauks", kind: "text", listed: true, values: ["a"], texts: ["a"], ...patch });
const snapshot = (fields: Record<string, Partial<FieldState>>): FieldSnapshot => new Map(Object.entries(fields).map(([name, patch]) => [name, field(patch)]));
const lines = (before: Record<string, Partial<FieldState>>, after: Record<string, Partial<FieldState>>) =>
  diffSnapshots(snapshot(before), snapshot(after)).map(({ before: from, after: to }) => [from, to]);

describe("what a form changes", () => {
  test("nothing for the same fields", () => {
    const same = { name: {}, teamIds: { kind: "multi" as const, values: ["1", "2"], texts: ["U15", "U17"] } };
    assert.deepEqual(diffSnapshots(snapshot(same), snapshot(same)), []);
  });

  test("a choice reads as its option, an empty one as a dash", () => {
    assert.deepEqual(lines({ s: { values: ["1"], texts: ["2026"] } }, { s: { values: [""], texts: [""] } }), [["2026", "—"]]);
  });

  test("a box reads as yes or no", () => {
    const off = { kind: "check" as const, values: [], texts: [] };
    const on = { kind: "check" as const, values: ["on"], texts: ["Aktīva"] };
    assert.deepEqual(lines({ x: on }, { x: off }), [["jā", "nē"]]);
    assert.deepEqual(lines({ x: off }, { x: on }), [["nē", "jā"]]);
  });

  test("a list of boxes reads as what was added and taken away; removing boxes read the other way", () => {
    const before = { kind: "multi" as const, values: ["1"], texts: ["U17"] };
    const after = { kind: "multi" as const, values: ["2"], texts: ["U15"] };
    assert.deepEqual(lines({ t: before }, { t: after }), [["", "+ U15; − U17"]]);
    const none = { kind: "multi" as const, values: [], texts: [], negate: true };
    assert.deepEqual(lines({ r: none }, { r: { ...none, values: ["/a.jpg"], texts: ["1. attēls"] } }), [["", "− 1. attēls"]]);
  });

  test("a long text and a password are never printed", () => {
    const long = (text: string) => ({ kind: "long" as const, values: [text], texts: [text] });
    assert.deepEqual(lines({ b: long("<p>vecais</p>") }, { b: long("<p>jaunais</p>") }), [["", "teksts mainīts"]]);
    assert.deepEqual(lines({ b: long("") }, { b: long("x") }), [["", "teksts ievadīts"]]);
    assert.deepEqual(lines({ b: long("x") }, { b: long("") }), [["", "teksts izdzēsts"]]);
    const secret = (text: string) => ({ kind: "secret" as const, values: [text], texts: [text] });
    assert.deepEqual(lines({ p: secret("viens") }, { p: secret("divi") }), [["", "mainīta"]]);
  });

  test("a very long single value is cut", () => {
    const [[, after]] = lines({ n: {} }, { n: { values: ["z".repeat(500)], texts: ["z".repeat(500)] } });
    assert.ok(after.length < 100 && after.endsWith("…"));
  });

  test("a chosen file reads by its name", () => {
    const empty = { kind: "file" as const, values: [], texts: [] };
    assert.deepEqual(lines({ f: empty }, { f: { kind: "file", values: ["a.jpg:5"], texts: ["a.jpg"] } }), [["", "jauns fails: a.jpg"]]);
    assert.deepEqual(lines({ f: empty }, { f: { kind: "file", values: ["a:1", "b:2"], texts: ["a", "b"] } }), [["", "jauni faili: 2"]]);
  });

  test("a hidden field without a name counts but is not listed", () => {
    const [change] = diffSnapshots(snapshot({ h: { listed: false } }), snapshot({ h: { listed: false, values: ["b"] } }));
    assert.equal(change.listed, false);
  });

  test("a field that appeared empty is no change; one that went away filled is", () => {
    assert.deepEqual(lines({}, { end: { values: [""], texts: [""] } }), []);
    assert.deepEqual(lines({ end: { values: ["2"], texts: ["02.05.2027"] } }, {}), [["02.05.2027", "—"]]);
  });

  test("a new record lists what is filled, ticks included", () => {
    const filled = snapshot({ name: {}, note: { values: [""], texts: [""] }, on: { kind: "check", values: ["on"], texts: ["x"] }, off: { kind: "check", values: [], texts: [] } });
    assert.deepEqual(diffSnapshots(new Map(), filled).map((change) => [change.name, change.before, change.after]), [["name", "—", "a"], ["on", "—", "jā"]]);
  });
});

const change = (name: string, ...values: string[]) => diffSnapshots(snapshot({ [name]: { values: ["before"] } }), snapshot({ [name]: { values } }));

describe("what the site will show", () => {
  test("a venue's name and address both change the site and the calendars", () => {
    assert.match(siteEffectLines("venue", change("address", "Parauga iela 2"))[0], /Adrese mainīsies.*\.ics/);
  });

  test("a box says one thing ticked and another unticked", () => {
    assert.match(siteEffectLines("team", change("isActive", "on"))[0], /atkal būs mājaslapā/);
    assert.match(siteEffectLines("team", change("isActive"))[0], /pazudīs/);
  });

  test("a field without a text adds no line, and a line is said once", () => {
    assert.deepEqual(siteEffectLines("team", change("gender", "female")), []);
    assert.equal(siteEffectLines("game", [...change("homeScore", "1"), ...change("awayScore", "2")]).length, 1);
    assert.match(siteEffectLines("game", change("status", "cancelled"))[0], /pazudīs/);
  });

  test("a postponed game stays on the site; a team-less event is for everyone; the footer follows the settings", () => {
    assert.match(siteEffectLines("game", change("status", "postponed"))[0], /paliks mājaslapā.*«Pārcelta»/);
    assert.match(NEW_RECORD_EFFECTS.game(change("status", "postponed"))[0], /ar atzīmi «Pārcelta»/);
    assert.match(NEW_RECORD_EFFECTS.game(change("status", "cancelled"))[0], /nav redzama/);
    assert.match(siteEffectLines("event", change("teamIds"))[0], /bez komandām tas ir visos/);
    assert.match(siteEffectLines("siteSettings", change("phone", "1"))[0], /kājenē/);
    assert.match(siteEffectLines("siteSettings", change("email", "a@b.lv"))[0], /kājenē un pogā «Sazināties»/);
    assert.match(siteEffectLines("championship", change("isScoreless", "on"))[0], /vairs nebūs «Sākums» sarakstā/);
  });

  test("a gallery is said as the list it will be, not as replaced; an emptied one is gone", () => {
    const list = (count: number) => galleryListText({ base: [1], items: Array.from({ length: count }, (_, index) => ({ new: index, caption: "" })) });
    const article = siteEffectLines("article", change("galleryList", list(2), "foto.png:10"));
    assert.equal(article.length, 1);
    assert.match(article[0], /raksta lapā.*2 foto.*secībā/i);
    assert.doesNotMatch(article[0], /aizstās/);
    assert.match(siteEffectLines("event", change("galleryList", list(1)))[0], /pasākuma lapā.*1 foto/i);
    assert.match(siteEffectLines("event", change("galleryList", list(0)))[0], /pazudīs/);
  });

  test("a rename says the old name is kept, a change of spelling does not", () => {
    for (const key of ["venue", "opponent"] as const) {
      const typed = (value: string) => snapshot({ name: { values: [value], texts: [value] } });
      const renamedTo = (value: string) => siteEffectLines(key, diffSnapshots(typed("Vecais"), typed(value)))[0];
      assert.match(renamedTo("Jaunais"), /«Vecais» saglabās kā nosaukuma variantu/);
      assert.doesNotMatch(renamedTo("VECAIS"), /saglabās/);
    }
  });

  test("every list with arrows says what a new order does", () => {
    for (const list of ["seasons", "teams", "clubPages"] as const) assert.ok(TABLE_EFFECTS[list], list);
  });

  test("the site is never promised to change «uzreiz»", () => {
    const texts = [readFileSync("src/lib/admin-site-effects.ts", "utf8").replace(/^\/\/.*$/gm, ""), NEW_RECORD_EFFECTS.article().join()];
    assert.deepEqual(texts.filter((text) => text.includes("uzreiz")), []);
  });

  test("every text belongs to a field its form has", () => {
    const admin = "src/app/admin/(protected)";
    const forms: Record<SiteEffectKey, string[]> = {
      sport: [`${admin}/sezonas/veids/[id]/sport-form.tsx`],
      championship: [`${admin}/cempionati/[id]/championship-form.tsx`],
      entry: [`${admin}/cempionati/pieteikums/[id]/entry-form.tsx`, "src/components/admin/team-checks.tsx"],
      team: [`${admin}/komandas/[id]/team-form.tsx`],
      player: [`${admin}/speletaji/[id]/player-form.tsx`],
      staff: [`${admin}/vadiba/[id]/staff-form.tsx`],
      venue: [`${admin}/vietas/[id]/venue-form.tsx`],
      opponent: [`${admin}/pretinieki/[id]/opponent-form.tsx`],
      game: [`${admin}/speles/[id]/game-form.tsx`],
      article: [`${admin}/jaunumi/[id]/article-form.tsx`, "src/components/admin/gallery-editor.tsx"],
      event: [`${admin}/events/[id]/event-form.tsx`, "src/components/admin/gallery-editor.tsx"],
      partner: [`${admin}/partners/[id]/partner-form.tsx`],
      clubPage: [`${admin}/club-pages/[id]/club-page-form.tsx`, "src/components/admin/page-photos-editor.tsx"],
      siteSettings: [`${admin}/site-settings/site-settings-form.tsx`],
      source: [`${admin}/cempionati/pieteikums/[id]/sources-editor.tsx`],
    };
    // Names built from a variable in the form.
    const built: Record<string, string> = {
      homeSide: "data-change-key={`${side}Side`}", awaySide: "data-change-key={`${side}Side`}",
      galleryList: "name={GALLERY_LIST_FIELD}",
      "link:team": "name={`link:${link.name}`}", "link:tournament": "name={`link:${link.name}`}", "link:table": "name={`link:${link.name}`}",
    };
    for (const [key, files] of Object.entries(forms) as [SiteEffectKey, string[]][]) {
      const source = files.map((file) => readFileSync(file, "utf8")).join("\n");
      const missing = Object.keys(SITE_EFFECTS[key]).filter((name) => !source.includes(built[name] ?? `name="${name}"`));
      assert.deepEqual(missing, [], key);
    }
  });
});

describe("every writing form asks first", () => {
  const roots = ["src/app/admin/(protected)", "src/components/admin"];
  const files = roots.flatMap((root) => (readdirSync(root, { recursive: true }) as string[])
    .filter((file) => file.endsWith(".tsx")).map((file) => `${root}/${file}`));

  test("a form sends through a window", () => {
    const silent = files.filter((file) => {
      const source = readFileSync(file, "utf8");
      // Taking `submit` sends without asking, even in a file that has a window for something else.
      return /\bsubmit\b[^}\n]*\} = useAdminForm/.test(source) || (/useAdminForm[(<]/.test(source) && !source.includes("<ConfirmDialog"));
    });
    assert.deepEqual(silent, []);
  });

  test("the table editors save together: no action that writes one row is left", () => {
    const removed = [
      "saveRosterRow", "takeRosterRowFromProfile", "removeRosterRow", "addRosterPlayer", "addNewRosterPlayer", "saveEntryRosterRow",
      "removeEntryRosterRow", "addLineupRow", "updateLineupRow", "removeLineupRow", "saveGameEvent", "deleteGameEvent", "moveGameEvent",
      "addGameStaffRow", "updateGameStaffRole", "removeGameStaffRow", "addReferee", "updateRefereeRole", "removeReferee", "createRole",
      "updateRole", "deleteRole", "moveRole", "addPosition", "updatePositionRole", "deletePosition",
    ];
    const sources = (readdirSync("src", { recursive: true }) as string[])
      .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts"))
      .map((file) => `src/${file}`);
    const named = new RegExp(`\\b(${removed.join("|")})\\b`);
    assert.deepEqual(sources.filter((file) => named.test(readFileSync(file, "utf8"))), []);
  });

  test("what reloads a roster waits while its table holds unsaved edits", () => {
    const team = readFileSync("src/app/admin/(protected)/komandas/[id]/roster-editor.tsx", "utf8");
    for (const part of ["<MoveForm", "<CopyForm", "<RosterImport"]) assert.match(team, new RegExp(`${part}[^]*?isBlocked=\\{dirty\\}`), part);
    const entry = readFileSync("src/app/admin/(protected)/cempionati/pieteikums/[id]/entry-roster-editor.tsx", "utf8");
    assert.equal(entry.match(/disabled=\{dirty\}/g)?.length, 2);
    assert.match(entry, /blockedReason=\{blockedReason\}/);
  });

  test("a field whose value code sets tells its form", () => {
    for (const file of [
      "src/components/admin/time-select.tsx", "src/components/admin/date-field.tsx", "src/components/admin/rich-text-editor.tsx",
      "src/components/admin/page-actions-editor.tsx", "src/app/admin/(protected)/vadiba/[id]/player-picker.tsx",
    ]) assert.match(readFileSync(file, "utf8"), /useAnnounceInput\(/, file);
  });
});
