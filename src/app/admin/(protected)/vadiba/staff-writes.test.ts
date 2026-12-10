import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { asc, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadStaffCard } from "@/lib/admin-club-data";
import { loadRecordHistory } from "@/lib/admin-record-history";

import { filesIn, journalMark, journalSince, journalSummary, placeFile, pngFile, servedStatus } from "../../../../../test/admin-content";
import { applySchema, db } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { addAlias, deleteAlias, deleteStaff, saveStaff } from "./staff-writes";
import { addPosition, deletePosition, deleteRole, moveRole, saveRole, updatePositionRole } from "../../../../../test/admin-rows";

// The Vadība screen: a person's card, positions, name variants and roles, all through the write layer as the admin.
// The photo is a shared `photos` row (replacing or unlinking it never touches the player's photo or the file);
// "also a player" links a player to one person only; people and roles with references are refused, not broken.

let data: Dataset;
const afterCommit = () => {};
const SHARED_URL = "/uploads/players/paraugs-a.png";

async function person(id: number) {
  const [row] = await db.select().from(schema.staff).where(eq(schema.staff.id, id));
  return row;
}

async function newPerson(name: string, fields: Record<string, string | File> = {}) {
  const result = await saveStaff(null, formData({ name, status: "active", isVisible: "on", ...fields }), afterCommit);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok.id;
}

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  placeFile(SHARED_URL);
});

describe("saveStaff", () => {
  test("a new person: birthdate stored as YYYY-MM-DD, description sanitized, photo row first; all journaled as the admin", async () => {
    const mark = await journalMark();
    const id = await newPerson("Jānis Izdomātais", {
      birthdate: "5.3.1980", description: "<p>UEFA B <img src=x onerror=alert(1)></p>", status: "former", photo: pngFile(),
    });
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["photos create", "staff create"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    const saved = await person(id);
    assert.deepEqual([saved.birthdate, saved.status, saved.isVisible], ["1980-03-05", "former", true]);
    assert.equal(saved.description, "<p>UEFA B </p>");
    assert.equal(filesIn("coaches").length, 1);
  });

  test("a wrong birthdate or no status is refused before anything is stored", async () => {
    const mark = await journalMark();
    assert.deepEqual(await saveStaff(null, formData({ name: "X", birthdate: "31.02.1980", status: "active" }), afterCommit), {
      error: "Nederīgs datums. Formāts: DD.MM.GGGG.",
    });
    assert.deepEqual(await saveStaff(null, formData({ name: "X", status: "" }), afterCommit), { error: "Jāizvēlas statuss." });
    assert.deepEqual(await journalSince(mark), []);
  });

  test("an unchanged save writes nothing", async () => {
    const coach = await person(data.staff.coach);
    const mark = await journalMark();
    const result = await saveStaff(coach.id, formData({ name: coach.name, description: coach.description ?? "", status: coach.status, isVisible: "on" }), afterCommit);
    assert.ok("ok" in result);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("shared photo: replacing or unlinking the person's photo keeps the player's photo and the file is still served", async () => {
    const id = await newPerson("Kopīgais Foto");
    await db.update(schema.staff).set({ photoId: data.photos.shared }).where(eq(schema.staff.id, id));
    const fields = { name: "Kopīgais Foto", status: "active", isVisible: "on" };

    assert.ok("ok" in await saveStaff(id, formData({ ...fields, photo: pngFile() }), afterCommit));
    assert.notEqual((await person(id)).photoId, data.photos.shared);
    const [player] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.namesakeOlder));
    assert.equal(player.photoId, data.photos.shared, "the player keeps the shared photo");
    assert.equal(await servedStatus(SHARED_URL), 200);

    await db.update(schema.staff).set({ photoId: data.photos.shared }).where(eq(schema.staff.id, id));
    const mark = await journalMark();
    assert.ok("ok" in await saveStaff(id, formData({ ...fields, removePhoto: "on" }), afterCommit));
    assert.deepEqual((await journalSince(mark)).map((row) => row.after), [{ photo_id: null }]);
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1);
    assert.equal(await servedStatus(SHARED_URL), 200);
  });

  test("'tas pats spēlētājs': one player per person; another name is a hint, the same date in the stored form is not", async () => {
    const id = await newPerson("Pēteris Paraugs", { birthdate: "14.03.2011", playerId: String(data.players.namesakeOlder) });
    let card = await loadStaffCard(id);
    assert.equal(card?.linkedPlayer?.id, data.players.namesakeOlder);
    assert.equal(card?.playerMismatch, null, "same name, same date: no hint");

    assert.ok("ok" in await saveStaff(id, formData({ name: "P. Paraugs", birthdate: "14.03.2011", status: "active", playerId: String(data.players.namesakeOlder) }), afterCommit));
    card = await loadStaffCard(id);
    assert.deepEqual(card?.playerMismatch, { nameDiffers: true, birthdateDiffers: false });

    assert.deepEqual(
      await saveStaff(data.staff.coach, formData({ name: "Andris Trenerītis", status: "active", playerId: String(data.players.namesakeOlder) }), afterCommit),
      { error: "Šis spēlētājs jau ir saistīts ar citu vadības cilvēku (P. Paraugs)." },
    );
    assert.deepEqual(await saveStaff(null, formData({ name: "X", status: "active", playerId: "9999" }), afterCommit), {
      error: "Izvēlētais spēlētājs vairs nav atrodams.",
    });
  });
});

describe("positions and name variants", () => {
  test("a team name used in both sports is shown with its sport, so the coach's two U15 positions differ", async () => {
    const card = await loadStaffCard(data.staff.coach);
    assert.deepEqual(card?.positions.map((position) => position.teamLabel).sort(), ["U15 (Futbols)", "U15 (Futzāls)"]);
  });

  test("a role in a team and in the whole club; the same one twice is refused; removal is journaled; history shows both", async () => {
    const id = await newPerson("Amatu Cilvēks");
    const mark = await journalMark();
    const inTeam = await addPosition(id, formData({ roleId: String(data.roles.headCoach), teamId: String(data.teams.footballU15) }), afterCommit);
    const inClub = await addPosition(id, formData({ roleId: String(data.roles.headCoach), teamId: "" }), afterCommit);
    assert.ok("ok" in inTeam && "ok" in inClub);
    assert.deepEqual(await addPosition(id, formData({ roleId: String(data.roles.headCoach), teamId: String(data.teams.footballU15) }), afterCommit), {
      error: "Šāds amats šim cilvēkam jau ir.",
    });
    assert.deepEqual(await addPosition(id, formData({ roleId: String(data.roles.headCoach), teamId: "" }), afterCommit), {
      error: "Šāds amats šim cilvēkam jau ir.",
    });
    assert.deepEqual(await addPosition(id, formData({ roleId: "" }), afterCommit), { error: "Jāizvēlas loma." });
    assert.deepEqual(await deletePosition(inClub.ok.id, afterCommit), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["staff_positions create", "staff_positions create", "staff_positions delete"]);

    const history = await loadRecordHistory(schema.staff, id);
    assert.deepEqual(history.map((row) => `${row.table} ${row.action}`), [
      "staff_positions delete", "staff_positions create", "staff_positions create", "staff create",
    ]);
  });

  test("a name variant and a source number; a number belongs to one person; a wrong variant is deleted", async () => {
    const id = await newPerson("Variantu Cilvēks");
    const name = await addAlias(id, formData({ kind: "name", value: "V. Cilvēks" }), afterCommit);
    const number = await addAlias(id, formData({ kind: "external_id", sourceType: "lff", value: "12345" }), afterCommit);
    assert.ok("ok" in name && "ok" in number);
    assert.deepEqual(await addAlias(id, formData({ kind: "name", value: "V. Cilvēks" }), afterCommit), { error: "Šāds variants jau ir." });
    assert.deepEqual(await addAlias(data.staff.coach, formData({ kind: "external_id", sourceType: "lff", value: "12345" }), afterCommit), {
      error: "Šis avota numurs jau piesaistīts citam cilvēkam.",
    });
    assert.deepEqual(await addAlias(id, formData({ kind: "external_id", sourceType: "", value: "1" }), afterCommit), { error: "Numuram jāizvēlas avots." });
    assert.deepEqual(await deleteAlias(name.ok.id, afterCommit), { ok: null });
    const left = await db.select().from(schema.staffAliases).where(eq(schema.staffAliases.ownerId, id));
    assert.deepEqual(left.map((alias) => [alias.kind, alias.sourceType, alias.value]), [["external_id", "lff", "12345"]]);
  });
});

describe("one role per person per team", () => {
  const TAKEN = "Šim cilvēkam šajā komandā jau ir loma: vienā komandā ir viena loma. Mainiet to tabulas rindā.";

  test("a second role in the same team is refused; club posts may be several", async () => {
    const id = await newPerson("Vienas Lomas Cilvēks");
    const other = await saveRole(null, formData({ name: "Fizioterapeits" }), afterCommit);
    assert.ok("ok" in other);
    const position = (roleId: number, teamId: number | null) => formData({ roleId: String(roleId), teamId: teamId === null ? "" : String(teamId) });

    assert.ok("ok" in await addPosition(id, position(data.roles.headCoach, data.teams.footballU15), afterCommit));
    assert.deepEqual(await addPosition(id, position(other.ok.id, data.teams.footballU15), afterCommit), { error: TAKEN });
    assert.ok("ok" in await addPosition(id, position(data.roles.headCoach, null), afterCommit));
    assert.ok("ok" in await addPosition(id, position(other.ok.id, null), afterCommit), "two posts in the club");
    assert.equal((await loadStaffCard(id))?.positions.length, 3);
    // The roles tests below expect the dataset's own roles only.
    await deleteStaff(id, afterCommit);
    await deleteRole(other.ok.id, afterCommit);
  });

  test("the role of a position is changed in place; a club role the person already holds is refused", async () => {
    const id = await newPerson("Lomu Maiņas Cilvēks");
    const role = await saveRole(null, formData({ name: "Masieris" }), afterCommit);
    assert.ok("ok" in role);
    const inTeam = await addPosition(id, formData({ roleId: String(data.roles.headCoach), teamId: String(data.teams.footballU15) }), afterCommit);
    const first = await addPosition(id, formData({ roleId: String(data.roles.headCoach), teamId: "" }), afterCommit);
    const second = await addPosition(id, formData({ roleId: String(role.ok.id), teamId: "" }), afterCommit);
    assert.ok("ok" in inTeam && "ok" in first && "ok" in second);

    const mark = await journalMark();
    assert.deepEqual(await updatePositionRole(inTeam.ok.id, formData({ roleId: String(role.ok.id) }), afterCommit), { ok: { id: inTeam.ok.id } });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["staff_positions update"]);
    const changed = (await loadStaffCard(id))?.positions.find((position) => position.id === inTeam.ok.id);
    assert.deepEqual([changed?.role.id, changed?.teamId], [role.ok.id, data.teams.footballU15], "the team stays");

    assert.deepEqual(await updatePositionRole(second.ok.id, formData({ roleId: String(data.roles.headCoach) }), afterCommit), { error: "Šāds amats šim cilvēkam jau ir." });
    assert.deepEqual(await updatePositionRole(second.ok.id, formData({ roleId: "9999" }), afterCommit), { error: "Izvēlētā loma vairs nav atrodama." });
    await deleteStaff(id, afterCommit);
    await deleteRole(role.ok.id, afterCommit);
  });
});

describe("deleteStaff", () => {
  test("an article author is refused with what refers to him; nothing is deleted", async () => {
    const refused = await deleteStaff(data.staff.coach, afterCommit);
    assert.deepEqual(refused, {
      error: "Cilvēku nevar dzēst: uz to atsaucas citi ieraksti (raksti: 1). Cilvēku ar vēsturi atzīmējiet kā bijušo vai paslēpiet.",
    });
    assert.ok(await person(data.staff.coach));
  });

  test("a person with positions, a variant and the shared photo: parts journaled before the person; the photo and file stay", async () => {
    const id = await newPerson("Dzēšamais Cilvēks");
    await addPosition(id, formData({ roleId: String(data.roles.headCoach), teamId: "" }), afterCommit);
    await addAlias(id, formData({ kind: "name", value: "D. Cilvēks" }), afterCommit);
    await db.update(schema.staff).set({ photoId: data.photos.shared }).where(eq(schema.staff.id, id));
    const mark = await journalMark();
    assert.deepEqual(await deleteStaff(id, afterCommit), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["staff_aliases delete", "staff_positions delete", "staff delete"]);
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1);
    assert.equal(await servedStatus(SHARED_URL), 200);
  });
});

describe("roles", () => {
  async function roleOrder() {
    const rows = await db.select().from(schema.staffRoles).orderBy(asc(schema.staffRoles.sortOrder), asc(schema.staffRoles.name));
    return rows.map((role) => [role.name, role.sortOrder]);
  }

  test("a role name is unique; a role in use is refused; an unused one is deleted", async () => {
    assert.deepEqual(await saveRole(null, formData({ name: "Galvenais treneris" }), afterCommit), { error: "Loma ar šādu nosaukumu jau ir. Ja divas lomas mainās nosaukumiem, saglabājiet to divās reizēs." });
    const refused = await deleteRole(data.roles.headCoach, afterCommit);
    assert.ok("error" in refused);
    assert.match(refused.error, /^Lomu nevar dzēst: uz to atsaucas citi ieraksti \(amati: \d+\)\. Vispirms noņemiet amatus ar šo lomu\.$/);
    const created = await saveRole(null, formData({ name: "Pagaidu loma" }), afterCommit);
    assert.ok("ok" in created);
    assert.deepEqual(await deleteRole(created.ok.id, afterCommit), { ok: null });
  });

  test("moving a role renumbers the order as shown: roles without a number follow by name and get a place", async () => {
    const assistant = await saveRole(null, formData({ name: "Asistents" }), afterCommit);
    const keeperCoach = await saveRole(null, formData({ name: "Vārtsargu treneris", sortOrder: "2" }), afterCommit);
    assert.ok("ok" in assistant && "ok" in keeperCoach);
    // Shown: Galvenais treneris (1), Vārtsargu treneris (2), Asistents (none).
    const mark = await journalMark();
    assert.deepEqual(await moveRole(assistant.ok.id, "up", afterCommit), { ok: null });
    assert.deepEqual(await roleOrder(), [["Galvenais treneris", 1], ["Asistents", 2], ["Vārtsargu treneris", 3]]);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["staff_roles update", "staff_roles update"]);
    assert.deepEqual(await moveRole(data.roles.headCoach, "up", afterCommit), { ok: null });
    assert.deepEqual(await roleOrder(), [["Galvenais treneris", 1], ["Asistents", 2], ["Vārtsargu treneris", 3]], "the first role stays first");
  });
});
