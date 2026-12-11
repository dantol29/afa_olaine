import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { eq, isNull } from "drizzle-orm";

import { syncRuns, venues } from "@/db/schema";
import { CRON_STATUS, handleCronSync, type CronEnv } from "@/lib/sync/run/cron";
import { withWrite } from "@/lib/write/audit-write";
import { START } from "@/lib/sync/run/run-test-support";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL } from "../../../../test/sync-database";
import { CLUBS, createSyncWorld, setTeamPage, type SyncWorld } from "../../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../../test/db";

// The schedule's address with fake dependencies: the secret check, the answer at once, the refusals.

const SECRET = "invented-cron-secret";
let world: SyncWorld;
let scheduled: (() => Promise<void>)[];
let created: number;
let env: CronEnv;

const call = (headers: Record<string, string> = {}, query = "") =>
  handleCronSync(new Request(`http://localhost:3000/api/cron/sync-fixtures${query}`, { method: "POST", headers }), env);
const bearer = (secret: string) => ({ authorization: `Bearer ${secret}` });
const wholeRuns = () => world.main.select().from(syncRuns).where(isNull(syncRuns.sourceId));

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  scheduled = [];
  created = 0;
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, []);
  setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, []);
  env = {
    secret: SECRET,
    createDeps: () => {
      created += 1;
      return world.harness.deps;
    },
    schedule: (callback) => { scheduled.push(callback); },
  };
});

async function assertRefusedUnauthorized(response: Response) {
  assert.equal(response.status, CRON_STATUS.unauthorized);
  assert.deepEqual(await response.json(), { error: "Unauthorized" });
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(created, 0, "an unauthorised request must not even build the dependencies");
  assert.deepEqual(await wholeRuns(), [], "an unauthorised request must not write a run row");
  assert.equal(scheduled.length, 0);
}

describe("secret", () => {
  test("no credentials, a wrong or malformed header: 401, nothing written", async () => {
    await assertRefusedUnauthorized(await call());
    await assertRefusedUnauthorized(await call(bearer("wrong")));
    await assertRefusedUnauthorized(await call(bearer("")));
    await assertRefusedUnauthorized(await call({ authorization: `Basic ${SECRET}` }));
    await assertRefusedUnauthorized(await call({ authorization: SECRET }));
  });

  test("the right secret in the address is not read, with or without a header", async () => {
    await assertRefusedUnauthorized(await call({}, `?secret=${SECRET}`));
    await assertRefusedUnauthorized(await call(bearer("wrong"), `?secret=${SECRET}`));
  });

  test("no secret configured: everything is refused, even an empty or 'undefined' one", async () => {
    env.secret = undefined;
    await assertRefusedUnauthorized(await call(bearer("")));
    await assertRefusedUnauthorized(await call(bearer("undefined")));
    await assertRefusedUnauthorized(await call({}, "?secret="));
    env.secret = "";
    await assertRefusedUnauthorized(await call(bearer("")));
  });

  test("the answer never shows the secret", async () => {
    const response = await call(bearer(SECRET));
    assert.doesNotMatch(await response.text(), new RegExp(SECRET));
  });
});

describe("start", () => {
  test("the right secret: 202 with the run number at once; the work follows after the answer", async () => {
    const response = await call(bearer(SECRET));
    assert.equal(response.status, CRON_STATUS.started);
    const body = (await response.json()) as { status: string; runId: number };
    assert.equal(body.status, "started");
    const [row] = await world.main.select().from(syncRuns).where(eq(syncRuns.id, body.runId));
    assert.equal(row.status, "running");
    assert.equal(scheduled.length, 1);
    await scheduled[0]();
    const [done] = await world.main.select().from(syncRuns).where(eq(syncRuns.id, body.runId));
    assert.notEqual(done.status, "running");
  });

  test("a run is going: 409 with the start time, no second run row, no work scheduled", async () => {
    await call(bearer(SECRET));
    const response = await call(bearer(SECRET));
    assert.equal(response.status, CRON_STATUS.running);
    const body = (await response.json()) as { status: string; since: string };
    assert.equal(body.status, "running");
    assert.equal(new Date(body.since).getTime(), START);
    assert.equal((await wholeRuns()).length, 1);
    assert.equal(scheduled.length, 1);
  });

  test("the database busy with another process: 503, and the holder still commits", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const holder = withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, async (writer) => {
      await writer.insert(venues, { name: "Held venue", createdAt: START });
      await gate;
    }, world.other);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const response = await call(bearer(SECRET));
    assert.equal(response.status, CRON_STATUS.busy);
    assert.deepEqual(await response.json(), { status: "busy" });
    assert.equal(scheduled.length, 0);
    release();
    await holder;
    assert.deepEqual(await wholeRuns(), []);
  });
});
