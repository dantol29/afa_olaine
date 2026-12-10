import { and, eq } from "drizzle-orm";

import { saveEntryRosterChanges, entryRosterVersion } from "@/app/admin/(protected)/cempionati/entry-roster-writes";
import { rosterVersion, saveRosterChanges } from "@/app/admin/(protected)/komandas/roster-writes";
import {
  eventVersion, gameStaffVersion, lineupVersion, refereeVersion, saveGameStaffChanges, saveLineupChanges, saveProtocolChanges,
} from "@/app/admin/(protected)/speles/protocol-writes";
import { positionVersion, roleVersion, savePositionChanges, saveRoleChanges } from "@/app/admin/(protected)/vadiba/staff-writes";
import * as schema from "@/db/schema";
import type { BatchSaveResult } from "@/lib/admin-batch";
import { draftField, movedKeys, ORDER_FIELD, orderVersion, removeField, rowField, TOUCHED_FIELD, versionField } from "@/lib/admin-batch-fields";
import { compareProtocolOrder } from "@/lib/admin-protocol-order";
import { compareRoles } from "@/lib/rules/staff-role";

import { db } from "./db";

// One-row saves for tests: each sends the table tab's save with a single added, changed or deleted row, with the
// version the screen would have shown. A refusal of the row comes back as { error }, as one row's save would.

type AfterCommit = () => void | Promise<void>;
type Save = (data: FormData) => Promise<BatchSaveResult>;

const DRAFT = "new-1";
/** The version of a row that is not there: whatever it is, the save finds the row gone. */
const GONE = "gone";

async function one(save: Save, key: string, data: FormData): Promise<{ ok: { id: number } } | { error: string }> {
  const result = await save(data);
  if ("error" in result) return { error: result.rowErrors?.[key] ?? result.error };
  return { ok: { id: result.ok.ids[key] ?? Number(key.slice(1)) } };
}

const done = async (result: Promise<{ ok: unknown } | { error: string }>): Promise<{ ok: null } | { error: string }> => {
  const answer = await result;
  return "error" in answer ? answer : { ok: null };
};

export function addedRow(kind: string, fields: FormData, key = DRAFT, into = new FormData()): FormData {
  for (const [name, value] of fields.entries()) into.append(draftField(kind, key, name), value);
  return into;
}

export function changedRow(key: string, version: string, fields: FormData, into = new FormData()): FormData {
  into.append(TOUCHED_FIELD, key);
  into.append(versionField(key), version);
  for (const [name, value] of fields.entries()) into.append(rowField(key, name), value);
  return into;
}

export function removedRow(key: string, version: string, into = new FormData()): FormData {
  into.append(removeField(key), "1");
  into.append(versionField(key), version);
  return into;
}

const find = async <Row>(query: Promise<Row[]>): Promise<Row | undefined> => (await query)[0];

// Roles

const roleRow = (id: number) => find(db.select().from(schema.staffRoles).where(eq(schema.staffRoles.id, id)));

export async function saveRole(roleId: number | null, fields: FormData, afterCommit: AfterCommit) {
  const save: Save = (data) => saveRoleChanges(data, afterCommit);
  if (roleId === null) return one(save, DRAFT, addedRow("r", fields));
  const row = await roleRow(roleId);
  return one(save, `r${roleId}`, changedRow(`r${roleId}`, row ? roleVersion(row) : GONE, fields));
}

export async function deleteRole(roleId: number, afterCommit: AfterCommit) {
  const row = await roleRow(roleId);
  return done(one((data) => saveRoleChanges(data, afterCommit), `r${roleId}`, removedRow(`r${roleId}`, row ? roleVersion(row) : GONE)));
}

/** The arrows of Vadība → Lomas: the shown order with one role moved, numbered 1, 2, 3… */
export async function moveRole(roleId: number, direction: "up" | "down", afterCommit: AfterCommit) {
  const roles = (await db.select().from(schema.staffRoles)).sort(compareRoles);
  const keys = roles.map((role) => `r${role.id}`);
  const next = movedKeys(keys, `r${roleId}`, direction);
  if (next.join() === keys.join()) return { ok: null };
  const data = new FormData();
  data.set(ORDER_FIELD, orderVersion(roles.map((role) => ({ id: role.id, place: role.sortOrder }))));
  for (const [index, key] of next.entries()) {
    const role = roles.find((candidate) => `r${candidate.id}` === key)!;
    if (role.sortOrder === index + 1) continue;
    const fields = new FormData();
    fields.set("sortOrder", String(index + 1));
    changedRow(key, roleVersion(role), fields, data);
  }
  return done(one((request) => saveRoleChanges(request, afterCommit), DRAFT, data));
}

// Positions of a person

const positionRow = (id: number) => find(db.select().from(schema.staffPositions).where(eq(schema.staffPositions.id, id)));

export function addPosition(staffId: number, fields: FormData, afterCommit: AfterCommit) {
  return one((data) => savePositionChanges(staffId, data, afterCommit), DRAFT, addedRow("p", fields));
}

export async function updatePositionRole(positionId: number, fields: FormData, afterCommit: AfterCommit) {
  const row = await positionRow(positionId);
  const key = `p${positionId}`;
  return one((data) => savePositionChanges(row!.staffId, data, afterCommit), key, changedRow(key, positionVersion(row!), fields));
}

export async function deletePosition(positionId: number, afterCommit: AfterCommit) {
  const row = await positionRow(positionId);
  const key = `p${positionId}`;
  return done(one((data) => savePositionChanges(row!.staffId, data, afterCommit), key, removedRow(key, positionVersion(row!))));
}

// An entry's roster

const entryRow = (id: number) => find(db.select().from(schema.entryRosters).where(eq(schema.entryRosters.id, id)));

export async function saveEntryRosterRow(rowId: number, fields: FormData, afterCommit: AfterCommit) {
  const row = await entryRow(rowId);
  const key = `r${rowId}`;
  return done(one((data) => saveEntryRosterChanges(row!.entryId, data, afterCommit), key, changedRow(key, entryRosterVersion(row!), fields)));
}

export async function removeEntryRosterRow(rowId: number, afterCommit: AfterCommit) {
  const row = await entryRow(rowId);
  const key = `r${rowId}`;
  return done(one((data) => saveEntryRosterChanges(row!.entryId, data, afterCommit), key, removedRow(key, entryRosterVersion(row!))));
}

// A team's roster

const rosterRow = (id: number) => find(db.select().from(schema.teamRosters).where(eq(schema.teamRosters.id, id)));

export async function addRosterPlayer(teamId: number, seasonId: number, playerId: number, afterCommit: AfterCommit) {
  const existed = await find(db.select().from(schema.teamRosters).where(and(
    eq(schema.teamRosters.playerId, playerId), eq(schema.teamRosters.teamId, teamId), eq(schema.teamRosters.seasonId, seasonId),
  )));
  const fields = new FormData();
  fields.set("playerId", String(playerId));
  const result = await one((data) => saveRosterChanges(teamId, seasonId, data, afterCommit), DRAFT, addedRow("r", fields));
  return "error" in result ? result : { ok: { placement: existed ? "returned" as const : "added" as const } };
}

export async function addNewRosterPlayer(teamId: number, seasonId: number, fields: FormData, afterCommit: AfterCommit) {
  const result = await one((data) => saveRosterChanges(teamId, seasonId, data, afterCommit), DRAFT, addedRow("r", fields));
  return "error" in result ? result : { ok: { playerId: result.ok.id } };
}

export async function saveRosterRow(rowId: number, fields: FormData, afterCommit: AfterCommit) {
  const row = await rosterRow(rowId);
  const key = `r${rowId}`;
  return done(one((data) => saveRosterChanges(row!.teamId, row!.seasonId, data, afterCommit), key, changedRow(key, rosterVersion(row!), fields)));
}

export async function removeRosterRow(rowId: number, afterCommit: AfterCommit) {
  const row = await rosterRow(rowId);
  const key = `r${rowId}`;
  return done(one((data) => saveRosterChanges(row!.teamId, row!.seasonId, data, afterCommit), key, removedRow(key, rosterVersion(row!))));
}

// A game's protocol

const eventRow = (id: number) => find(db.select().from(schema.gameEvents).where(eq(schema.gameEvents.id, id)));
const lineupRow = (id: number) => find(db.select().from(schema.gameLineups).where(eq(schema.gameLineups.id, id)));
const staffRow = (id: number) => find(db.select().from(schema.gameStaff).where(eq(schema.gameStaff.id, id)));
const refereeRow = (id: number) => find(db.select().from(schema.gameReferees).where(eq(schema.gameReferees.id, id)));

export async function saveGameEvent(gameId: number, eventId: number | null, fields: FormData, afterCommit: AfterCommit) {
  const save: Save = (data) => saveProtocolChanges(gameId, data, afterCommit);
  if (eventId === null) return one(save, DRAFT, addedRow("e", fields));
  const row = await eventRow(eventId);
  return one(save, `e${eventId}`, changedRow(`e${eventId}`, row ? eventVersion(row) : GONE, fields));
}

export async function deleteGameEvent(eventId: number, afterCommit: AfterCommit) {
  const row = await eventRow(eventId);
  const key = `e${eventId}`;
  return done(one((data) => saveProtocolChanges(row!.gameId, data, afterCommit), key, removedRow(key, eventVersion(row!))));
}

/** The arrows of Spēles → Protokols: the shown order with one line moved, numbered from 0. */
export async function moveGameEvent(eventId: number, direction: "up" | "down", afterCommit: AfterCommit) {
  const gameId = (await eventRow(eventId))!.gameId;
  const events = (await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, gameId))).sort(compareProtocolOrder);
  const keys = events.map((event) => `e${event.id}`);
  const next = movedKeys(keys, `e${eventId}`, direction);
  if (next.join() === keys.join()) return { ok: null };
  const data = new FormData();
  data.set(ORDER_FIELD, orderVersion(events.map((event) => ({ id: event.id, place: event.sequence }))));
  for (const [index, key] of next.entries()) {
    const event = events.find((candidate) => `e${candidate.id}` === key)!;
    if (event.sequence === index) continue;
    const fields = new FormData();
    fields.set("sequence", String(index));
    changedRow(key, eventVersion(event), fields, data);
  }
  return done(one((request) => saveProtocolChanges(gameId, request, afterCommit), DRAFT, data));
}

export function saveLineupRow(gameId: number, fields: FormData, afterCommit: AfterCommit) {
  return one((data) => saveLineupChanges(gameId, data, afterCommit), DRAFT, addedRow("l", fields));
}

export async function updateLineupRow(rowId: number, fields: FormData, afterCommit: AfterCommit) {
  const row = await lineupRow(rowId);
  const key = `l${rowId}`;
  return done(one((data) => saveLineupChanges(row!.gameId, data, afterCommit), key, changedRow(key, lineupVersion(row!), fields)));
}

export async function removeLineupRow(rowId: number, afterCommit: AfterCommit) {
  const row = await lineupRow(rowId);
  const key = `l${rowId}`;
  return done(one((data) => saveLineupChanges(row!.gameId, data, afterCommit), key, removedRow(key, lineupVersion(row!))));
}

export function saveGameStaffRow(gameId: number, fields: FormData, afterCommit: AfterCommit) {
  return one((data) => saveGameStaffChanges(gameId, data, afterCommit), DRAFT, addedRow("s", fields));
}

export async function updateGameStaffRole(rowId: number, fields: FormData, afterCommit: AfterCommit) {
  const row = await staffRow(rowId);
  const key = `s${rowId}`;
  return done(one((data) => saveGameStaffChanges(row!.gameId, data, afterCommit), key, changedRow(key, gameStaffVersion(row!), fields)));
}

export async function removeGameStaffRow(rowId: number, afterCommit: AfterCommit) {
  const row = await staffRow(rowId);
  const key = `s${rowId}`;
  return done(one((data) => saveGameStaffChanges(row!.gameId, data, afterCommit), key, removedRow(key, gameStaffVersion(row!))));
}

export function saveReferee(gameId: number, fields: FormData, afterCommit: AfterCommit) {
  return one((data) => saveGameStaffChanges(gameId, data, afterCommit), DRAFT, addedRow("j", fields));
}

export async function updateRefereeRole(rowId: number, fields: FormData, afterCommit: AfterCommit) {
  const row = await refereeRow(rowId);
  const key = `j${rowId}`;
  return done(one((data) => saveGameStaffChanges(row!.gameId, data, afterCommit), key, changedRow(key, refereeVersion(row!), fields)));
}

export async function removeReferee(rowId: number, afterCommit: AfterCommit) {
  const row = await refereeRow(rowId);
  const key = `j${rowId}`;
  return done(one((data) => saveGameStaffChanges(row!.gameId, data, afterCommit), key, removedRow(key, refereeVersion(row!))));
}
