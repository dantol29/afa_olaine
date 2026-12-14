import "server-only";

import { ORDER_FIELD, orderVersion } from "@/lib/admin-batch-fields";
import { AdminInputError, BatchRefusedError, saveAsAdmin } from "@/lib/admin-content-write";
import { GROUP_ORDER_PREFIX, type ListRow, type Numbering, renumberCircle } from "@/lib/list-order";
import type { AdminWrite, AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// The one save of the arrows of a list screen: all moved rows or nothing. The server reads the whole list again, so
// rows the admin did not see (hidden inactive teams, another sport) keep their places, and it numbers by position.

const ORDER_CHANGED_TEXT = "Saraksts mainījies; pārlādējiet lapu.";
const BAD_DATA_TEXT = "Nederīgi dati. Pārlādējiet lapu.";

export type OrderCircle = {
  /** The rows numbered together, in the order the list shows them. */
  rows: ListRow[];
  /** The rows the screen shows as one list, by the group's name. */
  groups: Record<string, number[]>;
};

/** The fingerprint the page sends with the list and the save compares: every row of every circle and its number. */
export const listVersion = (circles: readonly OrderCircle[]) => orderVersion(circles.flatMap((circle) => circle.rows));

/** The new orders sent by the screen, by group name; null when a list is not one of distinct record numbers. */
function sentGroups(formData: FormData): Map<string, number[]> | null {
  const groups = new Map<string, number[]>();
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith(GROUP_ORDER_PREFIX)) continue;
    const ids = String(value).split(",").map(Number);
    if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) return null;
    groups.set(name.slice(GROUP_ORDER_PREFIX.length), ids);
  }
  return groups;
}

export async function saveListOrder({ formData, by, numbering, read, write }: {
  formData: FormData;
  by: AdminWrite;
  numbering: Numbering;
  read: (executor: Executor) => Promise<OrderCircle[]>;
  write: (writer: AuditWriter, id: number, place: number) => Promise<unknown>;
}) {
  const sent = sentGroups(formData);
  if (!sent || sent.size === 0) return { error: BAD_DATA_TEXT };
  return saveAsAdmin([], by, async (writer) => {
    const circles = await read(writer.tx);
    if (formData.get(ORDER_FIELD) !== listVersion(circles)) throw new BatchRefusedError({}, ORDER_CHANGED_TEXT);
    let checked = 0;
    let changed = 0;
    for (const circle of circles) {
      const orders: number[][] = [];
      for (const [name, shown] of Object.entries(circle.groups)) {
        const order = sent.get(name);
        if (!order) continue;
        const known = new Set(shown);
        if (order.length !== shown.length || order.some((id) => !known.has(id))) throw new AdminInputError(BAD_DATA_TEXT);
        orders.push(order);
        checked += 1;
      }
      for (const change of renumberCircle(circle.rows, orders, numbering)) {
        await write(writer, change.id, change.to);
        changed += 1;
      }
    }
    if (checked !== sent.size) throw new AdminInputError(BAD_DATA_TEXT);
    return { changed };
  });
}
