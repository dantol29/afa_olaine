import "server-only";

import { eq, getTableColumns, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import { auditLog, games, gameSources, syncIgnoredGames, syncProposals, syncRuns } from "@/db/schema";
import { unmovableColumns } from "@/lib/admin-merge/references";
import { MERGE_INTO_KEY, MERGE_MARK_KEY, type MergeMark } from "@/lib/write/merge-mark";
import { isServiceTable, serviceWriter, type ServiceWriter } from "@/lib/write/service-write";
import {
  diffSnapshots, type Executor, partsOf, PROTOCOL_TABLES, recordKey, type RowKey, rowKey, type Snapshot,
  tableName, toSnapshot, whereKey,
} from "@/lib/write/table-keys";
import { checkBasis, type WriteBasis } from "@/lib/write/write-basis";
import { enqueueWrite } from "@/lib/write/write-queue";

// The only road for changes of club and site data: every row written here gets its audit_log row in the same
// transaction, so data and log commit or roll back together. Service tables go through service-write.ts; the two
// modules are the only database writers (write-scanner.test.ts).
//
// Photo files are never deleted here: deleting a `photos` row (or anything pointing at one) leaves the file on disk.
// Files are removed outside this layer: by the clean-up of a failed upload, and by Neizmantotie foto after its commit.

/**
 * Who writes: the admin, the sync on behalf of one connection, or the system (migration, seed). `userId` is the person
 * behind the write: always for the admin; for the sync only when it applies a person's answer (null: the background).
 * It is passed down explicitly, so a write that forgets it does not compile.
 */
export type WriteActor =
  | { actor: "admin"; userId: number }
  | { actor: "sync"; sourceId: number; userId: number | null }
  | { actor: "system" };

/** Another actor of the same transaction; the person stays the one of the writer it is taken from. */
export type ActorSwitch = { actor: "admin" } | { actor: "sync"; sourceId: number };

/** Who saves in the admin, and the cache reset of the saving action (see WriteContext). */
export type AdminWrite = { userId: number; afterCommit: () => void | Promise<void> };

/**
 * Service tables whose changes are journalled when a person makes them by a click that changes no club data (reject and
 * reopen a proposal, start a run, return a deleted game). The background's work on them is never journalled. A click
 * row's values never name a club record (no game_id and the like): the histories and the sync's "set by hand" rules
 * find rows by those columns.
 */
export const CLICK_TABLES = [syncProposals, syncRuns, syncIgnoredGames] as const;
export type ClickTable = (typeof CLICK_TABLES)[number];

export type WriteContext = WriteActor & {
  /**
   * Runs once after a successful commit, never after a rollback. Pass the public cache reset written in the calling
   * Server Action or Route Handler: the update of PUBLIC_CONTENT_CACHE_TAG and a path revalidation of each of
   * PAGES_AFTER_WRITE. Next refuses those calls during render, and render-revalidation.test.ts allows them only in
   * such files, so the layer cannot make them itself. Required, so no caller forgets it; scripts pass a no-op.
   */
  afterCommit: () => void | Promise<void>;
};

/** Pages built ahead of time from club data, reset after every write besides the public data tag. */
export const PAGES_AFTER_WRITE = ["/", "/feed.xml", "/sitemap.xml"] as const;

/** Layouts reset after a sync run or an answer of the Ielāde screens (the public layout and the admin lists the sync fills). */
export const RUN_RESET_LAYOUTS = ["/", "/admin/ielade", "/admin/cempionati", "/admin/speles", "/admin/speletaji"] as const;

/** Service marks that change without being news: their updates are not logged (creation and deletion are). */
const UNLOGGED_COLUMNS = new Map<SQLiteTable, readonly string[]>([[gameSources, ["last_seen_at"]]]);

/** Set on the game's `update` row when its whole protocol was replaced (the boundary of a "manual edit"). */
export const PROTOCOL_REPLACED = { protocol: "replaced" } as const;

/**
 * Options of a single write. `mark`: the row is part of a merge (merge-mark.ts); only the admin merges, so another
 * actor passing it is a code error. A deleted row's parts get the same mark. A marked update may change only the
 * columns a merge moves (admin-merge/references.ts): the mark hides the row from the "who set it" rules, so a value
 * the admin chose in a merge is written unmarked.
 */
export type WriteOptions = { mark?: MergeMark };

export class RowNotFoundError extends Error {
  constructor(readonly table: string, readonly key: string) {
    super(`${table} ${key} does not exist.`);
    this.name = "RowNotFoundError";
  }
}

type Protocol = {
  [Part in keyof ProtocolTables]?: Omit<ProtocolTables[Part]["$inferInsert"], "gameId">[];
};
type ProtocolTables = {
  events: (typeof PROTOCOL_TABLES)[0];
  lineups: (typeof PROTOCOL_TABLES)[1];
  staff: (typeof PROTOCOL_TABLES)[2];
  referees: (typeof PROTOCOL_TABLES)[3];
};
const PROTOCOL_PARTS: { [Part in keyof ProtocolTables]: ProtocolTables[Part] } = {
  events: PROTOCOL_TABLES[0], lineups: PROTOCOL_TABLES[1], staff: PROTOCOL_TABLES[2], referees: PROTOCOL_TABLES[3],
};

function createBaseWriter(tx: Executor, actor: WriteActor) {
  const service = serviceWriter(tx);
  const actorSourceId = actor.actor === "sync" ? actor.sourceId : null;

  function requireLoggedTable(table: SQLiteTable) {
    if (table === auditLog || isServiceTable(table)) {
      throw new Error(`${tableName(table)} is a service table; it is written by service-write.ts, without the log.`);
    }
  }

  function requireMarkAllowed(options: WriteOptions | undefined) {
    if (options?.mark !== undefined && actor.actor !== "admin") throw new Error("Only the admin's merges write rows with the merge mark.");
  }

  async function log(
    table: SQLiteTable, key: string, action: "create" | "update" | "delete", before: Snapshot | null, after: Snapshot | null,
    options?: WriteOptions,
  ) {
    // The mark goes into "became"; a deleted row has no "became" of its own, so there it is the only key.
    if (options?.mark !== undefined) {
      const { merge, into } = options.mark;
      after = { ...(after ?? {}), [MERGE_MARK_KEY]: merge, ...(into === undefined ? {} : { [MERGE_INTO_KEY]: into }) };
    }
    await tx.insert(auditLog).values({
      createdAt: Date.now(),
      actor: actor.actor,
      actorSourceId,
      actorUserId: actor.actor === "system" ? null : actor.userId,
      tableName: tableName(table),
      recordKey: key,
      action,
      beforeJson: before && JSON.stringify(before),
      afterJson: after && JSON.stringify(after),
    });
  }

  async function read<T extends SQLiteTable>(table: T, key: RowKey<T>): Promise<T["$inferSelect"]> {
    const [row] = await tx.select().from(table as SQLiteTable).where(whereKey(table, key)).limit(1);
    if (!row) throw new RowNotFoundError(tableName(table), recordKey(table, key));
    return row as T["$inferSelect"];
  }

  async function insert<T extends SQLiteTable>(table: T, values: T["$inferInsert"], options?: WriteOptions): Promise<T["$inferSelect"]> {
    requireLoggedTable(table);
    requireMarkAllowed(options);
    const [row] = await tx.insert(table).values(values as never).returning() as T["$inferSelect"][];
    await log(table, recordKey(table, row), "create", null, toSnapshot(table, row), options);
    return row;
  }

  /** Changes one row; logs only the changed columns. Nothing changed — no write, no log row. */
  async function update<T extends SQLiteTable>(
    table: T, key: RowKey<T>, values: Partial<T["$inferInsert"]>, options?: WriteOptions,
  ): Promise<T["$inferSelect"]> {
    requireLoggedTable(table);
    requireMarkAllowed(options);
    const before = await read(table, key);
    const changes = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
    if (options?.mark !== undefined) {
      const refused = unmovableColumns(table, Object.keys(changes));
      if (refused.length > 0) throw new Error(`A merge's marked update of ${tableName(table)} may not change ${refused.join(", ")}; write that choice unmarked.`);
    }
    const beforeSnapshot = toSnapshot(table, before);
    if (!diffSnapshots(table, beforeSnapshot, toSnapshot(table, { ...before, ...changes }))) return before;
    const [after] = await tx.update(table).set(changes as never).where(whereKey(table, key)).returning() as T["$inferSelect"][];
    const logged = diffSnapshots(table, beforeSnapshot, toSnapshot(table, after), UNLOGGED_COLUMNS.get(table));
    if (logged) await log(table, recordKey(table, after), "update", logged.before, logged.after, options);
    return after;
  }

  /**
   * Deletes one row with all its parts (every table that would cascade from it), parts first, each logged as a
   * whole row so the deleted record can be restored. Parts that are service rows (proposals of a game) are deleted
   * through the service module, unlogged. A part still referenced elsewhere ("restrict") fails the whole write.
   */
  async function remove<T extends SQLiteTable>(table: T, key: RowKey<T>, options?: WriteOptions): Promise<void> {
    requireLoggedTable(table);
    requireMarkAllowed(options);
    const row = await read(table, key) as Record<string, unknown>;
    for (const part of partsOf(table)) {
      const condition = sql.join(part.links.map(({ child, owner }) => sql`${child} = ${row[owner]}`), sql` AND `);
      if (isServiceTable(part.table)) {
        await service.delete(part.table).where(condition);
        continue;
      }
      const partRows = await tx.select().from(part.table).where(condition);
      for (const partRow of partRows) await remove(part.table, rowKey(part.table, partRow as RowKey<SQLiteTable>), options);
    }
    await tx.delete(table).where(whereKey(table, key as RowKey<T>));
    await log(table, recordKey(table, key), "delete", toSnapshot(table, row), null, options);
  }

  /**
   * Replaces the whole protocol of a game (events, lineups, staff, referees), an empty one included: old rows are
   * deleted and new ones created, each logged, then the game gets an `update` row with `protocol: "replaced"`.
   */
  async function replaceProtocol(gameId: number, protocol: Protocol) {
    await read(games, { id: gameId });
    const created: { [Part in keyof ProtocolTables]: ProtocolTables[Part]["$inferSelect"][] } = {
      events: [], lineups: [], staff: [], referees: [],
    };
    for (const part of Object.keys(PROTOCOL_PARTS) as (keyof ProtocolTables)[]) {
      const table = PROTOCOL_PARTS[part];
      const oldRows = await tx.select().from(table).where(eq(table.gameId, gameId));
      for (const oldRow of oldRows) await remove(table, { id: oldRow.id });
    }
    for (const part of Object.keys(PROTOCOL_PARTS) as (keyof ProtocolTables)[]) {
      const table = PROTOCOL_PARTS[part];
      for (const values of protocol[part] ?? []) {
        (created[part] as unknown[]).push(await insert(table, { ...values, gameId } as ProtocolTables[typeof part]["$inferInsert"]));
      }
    }
    await log(games, String(gameId), "update", null, { ...PROTOCOL_REPLACED });
    return created;
  }

  /**
   * Records that this writer's actor set these columns (property names) to the value they hold now, without changing
   * the row: an `update` row whose "was" and "becomes" are equal. For a value the admin typed into a row the sync
   * created, so that only that column counts as set by the admin (the sync's rules read who set a column last).
   */
  async function recordSet<T extends SQLiteTable>(table: T, key: RowKey<T>, columns: readonly (keyof T["$inferSelect"] & string)[]) {
    requireLoggedTable(table);
    const row = await read(table, key) as Record<string, unknown>;
    const definitions = getTableColumns(table) as Record<string, { name: string }>;
    const values = Object.fromEntries(columns.map((column) => [definitions[column].name, row[column]]));
    await log(table, recordKey(table, key), "update", values, values);
  }

  /** The journal row of a person's click on a service table, in the transaction that makes the change (CLICK_TABLES). */
  async function recordClick(table: ClickTable, key: { id: number }, action: "create" | "update" | "delete", before: Snapshot | null, after: Snapshot | null) {
    if (!(CLICK_TABLES as readonly SQLiteTable[]).includes(table)) throw new Error(`${tableName(table)} has no click rows in the journal.`);
    if (actor.actor !== "admin") throw new Error("Only a person's click is journalled on a service table.");
    await log(table, recordKey(table, key), action, before, after);
  }

  return {
    /** The open transaction, for reads that must see this write's own changes. */
    tx,
    /** Service tables in the same transaction (closing a proposal together with "apply"). */
    service: service as ServiceWriter,
    insert,
    update,
    remove,
    replaceProtocol,
    recordSet,
    recordClick,
    /** Re-reads the basis of the decision inside this transaction; throws BasisChangedError on a difference. */
    checkBasis: <T extends SQLiteTable>(basis: WriteBasis<T>) => checkBasis(tx, basis),
  };
}

type BaseWriter = ReturnType<typeof createBaseWriter>;

export type AuditWriter = BaseWriter & {
  /**
   * The same transaction written as another actor: an answer to a sync question, given by the admin, writes the club
   * data as the sync of its connection, and only what the admin typed in (a new player, cancelling a game) as the admin.
   */
  as: (other: ActorSwitch) => AuditWriter;
};

function createWriter(tx: Executor, actor: WriteActor): AuditWriter {
  const as = (other: ActorSwitch) => {
    const userId = actor.actor === "system" ? null : actor.userId;
    if (other.actor === "sync") return createWriter(tx, { ...other, userId });
    if (userId === null) throw new Error("A write as the admin needs the person: this writer has none.");
    return createWriter(tx, { actor: "admin", userId });
  };
  return { ...createBaseWriter(tx, actor), as };
}

/**
 * Runs `work` in one transaction with the writer of `context`'s actor, after the earlier writes of the same database
 * (write-queue.ts). Any error rolls back data and log together; `afterCommit` runs only after a successful commit.
 * Never call `withWrite` or `withServiceWrite` inside `work`: it throws NestedWriteError; use the writer.
 */
export async function withWrite<Result>(
  context: WriteContext,
  work: (writer: AuditWriter) => Promise<Result>,
  database: Executor = db,
): Promise<Result> {
  const { afterCommit, ...actor } = context;
  // The queue is released at the commit, before the cache reset, which needs no turn.
  const result = await enqueueWrite(database, () => database.transaction((tx) => work(createWriter(tx, actor))));
  try {
    await afterCommit();
  } catch (error) {
    // The data is saved; a failed reset only delays fresh pages until the cache expires, so the write still succeeds.
    console.error("Cache reset after a write failed", error);
  }
  return result;
}
