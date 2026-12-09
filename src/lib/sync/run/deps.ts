import type { Executor } from "@/lib/write/table-keys";

// What a run needs from the outside, passed in so tests (a map of invented pages, a fake clock, a pause at a
// checkpoint, a recording mailer) and the real server use the same code. Nothing here reads the global database,
// the real clock or the network by itself.

export type FetchRequest = { url: string; expect: "html" | "json" };
export type FetchResult = { ok: true; body: string } | { ok: false; error: string };
export type Fetcher = (request: FetchRequest) => Promise<FetchResult>;

/** Places of a run where a test may pause, advance the clock or change the data through a second session. */
export type SyncCheckpoint = "locked" | `read:${number}` | "planned" | `write:${string}` | "mailAccepted" | "beforeFinish";

export type MailMessage = { to: string; subject: string; text: string };
export type MailResult = { sent: true } | { sent: false; error: string };

export type RunDeps = {
  db: Executor;
  now: () => number;
  fetcher: Fetcher;
  sendMail: (message: MailMessage) => Promise<MailResult>;
  /**
   * Never called inside an open transaction: `write:<group>` comes before the write and `mailAccepted` between the
   * two transactions of the letter. A test that changes data from a second session at a checkpoint would otherwise
   * meet SQLITE_BUSY, and one in the same process would wait for the write queue forever.
   */
  checkpoint: (point: SyncCheckpoint) => Promise<void>;
  /** Asks the site to drop its public caches; defined by the route or action that starts the run. Called once. */
  resetCache: () => void;
};

/** The part of the dependencies that the lock, the run rows and the letter use. */
export type RunClock = Pick<RunDeps, "db" | "now">;

export const noCheckpoint: RunDeps["checkpoint"] = async () => {};
