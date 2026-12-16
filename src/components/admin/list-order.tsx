"use client";

import { type ComponentProps, createContext, type ReactNode, useContext, useEffect, useState } from "react";

import { CHANGED_ROW_CLASS, useCollectedEditor } from "@/components/admin/collected-editor";
import { MovedNote, MoveButtons, PlaceNumber } from "@/components/admin/move-buttons";
import { ListSearchContext, OrderLockContext } from "@/components/admin/order-contexts";
import { type BatchResult, movedKeys, rowField, shownOrder } from "@/lib/admin-batch-fields";
import { GROUP_ORDER_PREFIX, PLACE_FIELD } from "@/lib/list-order";
import { cn } from "@/lib/utils";

// The arrows of a list screen whose rows are drawn by the server (seasons, teams, club pages). The
// editor wraps the whole page: a group draws its rows in the shown order, and the slots inside a row (place,
// arrows, "bija 3.") learn from it where the row stands. Nothing is written until "Saglabāt" in the window.

const SEARCH_HINT = "Lai mainītu secību, notīriet meklēšanu.";

/** Group name to its record numbers in the shown order; only the groups that were moved. */
export type MovedOrders = Record<string, number[]>;

type ListState = {
  formId: string;
  orders: MovedOrders;
  movable: boolean;
  pending: boolean;
  move: (group: string, natural: readonly number[], id: number, direction: "up" | "down") => void;
};
type RowState = {
  id: number;
  name: string;
  place: number;
  was: number;
  isFirst: boolean;
  isLast: boolean;
  onMove: (direction: "up" | "down") => void;
};

const ListContext = createContext<ListState | null>(null);
const RowContext = createContext<RowState | null>(null);

const useRow = () => useContext(RowContext)!;

export function ListOrderEditor({ formId, title, action, version, resetKey = version, effects, warnings, fields = {}, children }: {
  formId: string;
  /** The window's question. */
  title: string;
  action: (data: FormData) => Promise<BatchResult>;
  /** The fingerprint of every row the save may number, computed by the server page. */
  version: string;
  /** Changes when the rows drawn change: what was moved is then dropped. */
  resetKey?: string;
  effects: string[];
  /** What the window says the new order will do. */
  warnings?: (orders: MovedOrders) => string[];
  /** Sent along with the order. */
  fields?: Record<string, string>;
  children: ReactNode;
}) {
  const [orders, setOrders] = useState<MovedOrders>({});
  const [isSearching, setSearching] = useState(false);
  const [drawn, setDrawn] = useState(resetKey);
  if (drawn !== resetKey) {
    setDrawn(resetKey);
    setOrders({});
  }
  const hasMoves = Object.keys(orders).length > 0;
  const editor = useCollectedEditor({
    formId,
    action,
    title,
    siteEffects: effects,
    reload: () => setOrders({}),
    order: { field: PLACE_FIELD, changed: hasMoves, version },
    warnings: () => warnings?.(orders) ?? [],
  });
  // The rows as they are now drawn are what the next changes are counted against.
  const { rebase } = editor;
  useEffect(() => { rebase(); }, [resetKey, rebase]);

  const move: ListState["move"] = (group, natural, id, direction) => {
    setOrders((current) => {
      const keys = natural.map(String);
      const next = movedKeys(shownOrder(current[group]?.map(String) ?? null, keys), String(id), direction);
      const rest = Object.fromEntries(Object.entries(current).filter(([name]) => name !== group));
      return next.join() === keys.join() ? rest : { ...rest, [group]: next.map(Number) };
    });
  };

  return (
    <ListContext.Provider value={{ formId, orders, movable: !isSearching, pending: editor.pending, move }}>
      <ListSearchContext.Provider value={setSearching}>
        <OrderLockContext.Provider value={hasMoves}>
          {/* A plain block: the page's own parts keep their widths and margins. */}
          <div>
            {children}
            {isSearching && <p className="mt-4 text-sm text-fg-subtle">{SEARCH_HINT}</p>}
            {Object.entries(orders).map(([group, ids]) => (
              <input key={group} type="hidden" form={formId} name={`${GROUP_ORDER_PREFIX}${group}`} value={ids.join()} readOnly />
            ))}
            {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" form={formId} name={name} value={value} readOnly />)}
            {/* Kept in the page while hidden: the rows' fields belong to its form. */}
            <div className={hasMoves ? "contents [&>form]:mt-6" : "hidden"}>{editor.saveBar}</div>
            {editor.dialog}
          </div>
        </OrderLockContext.Provider>
      </ListSearchContext.Provider>
    </ListContext.Provider>
  );
}

/** One list that is moved within: the rows of a sport or of a season. `row` is the server's own markup. */
export function OrderGroup({ id, items }: { id: string; items: { id: number; name: string; row: ReactNode }[] }) {
  const { orders, move } = useContext(ListContext)!;
  const natural = items.map((item) => item.id);
  const byId = new Map(items.map((item) => [item.id, item]));
  const order = shownOrder(orders[id]?.map(String) ?? null, natural.map(String)).map(Number);
  return order.map((rowId, index) => (
    <RowContext.Provider
      key={rowId}
      value={{
        id: rowId,
        name: byId.get(rowId)!.name,
        place: index + 1,
        was: natural.indexOf(rowId) + 1,
        isFirst: index === 0,
        isLast: index === order.length - 1,
        onMove: (direction) => move(id, natural, rowId, direction),
      }}
    >
      {byId.get(rowId)!.row}
    </RowContext.Provider>
  ));
}

type OrderRowProps =
  | ({ as: "tr"; idleClassName?: string } & ComponentProps<"tr">)
  | ({ as: "tbody"; idleClassName?: string } & ComponentProps<"tbody">);

/** A row (or a row's whole block) that is marked while it stands elsewhere than saved, and names itself in the window. */
export function OrderRow({ as, idleClassName, className, ...props }: OrderRowProps) {
  const row = useRow();
  // Typed as one of the two: the props were checked against the right one where they were given.
  const Element = as as "tr";
  return (
    <Element
      {...(props as ComponentProps<"tr">)}
      data-row-label={row.name}
      className={cn(className, row.place === row.was ? idleClassName : CHANGED_ROW_CLASS)}
    />
  );
}

/** The place of the row, and the field the save and the window read. */
export function RowPlace() {
  const list = useContext(ListContext)!;
  const row = useRow();
  return (
    <>
      <PlaceNumber place={row.place} />
      <input type="hidden" form={list.formId} name={rowField(`o${row.id}`, PLACE_FIELD)} value={row.place} data-change-label="Vieta" data-change-text={`${row.place}.`} readOnly />
    </>
  );
}

/** The arrows of the row, unless the list cannot be moved just now (a search). */
export function RowArrows() {
  const list = useContext(ListContext)!;
  const row = useRow();
  return list.movable ? <MoveButtons label={row.name} isFirst={row.isFirst} isLast={row.isLast} disabled={list.pending} onMove={row.onMove} /> : null;
}

export function RowMovedNote() {
  const row = useRow();
  return <MovedNote place={row.place} was={row.was} />;
}
