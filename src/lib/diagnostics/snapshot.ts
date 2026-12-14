import type { Client } from "@libsql/client";

import { enqueueWrite, withBusyRetry } from "@/lib/write/write-queue";
import type { Executor } from "@/lib/write/table-keys";

// A consistent copy of the live database. `VACUUM INTO` reads the whole file under a lock, so it takes its turn in the
// write queue like a write (src/lib/write/write-queue.ts): the background sync of this process cannot be committing
// meanwhile. Another process holding the file gets one retry (withBusyRetry), then the error goes to the caller.
// Writes nothing to the live database; the only file written is `target`.

export type SnapshotSource = Executor & { $client: Client };

export async function snapshotDatabase(source: SnapshotSource, target: string): Promise<void> {
  await enqueueWrite(source, () => withBusyRetry(() => source.$client.execute({ sql: "VACUUM INTO ?", args: [target] })));
}
