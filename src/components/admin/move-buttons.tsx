"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { movedKeys, shownOrder } from "@/lib/admin-batch-fields";
import { cn } from "@/lib/utils";

// The one way of ordering a list in the admin: two arrows at the right of a row, just before its delete button; the
// place number stands alone at the left. Used by every manually ordered list; nothing is written until the screen's own
// save. A list of one has no arrows; at an end of a list the impossible arrow keeps its space unseen.

const BUTTON_CLASS = "inline-flex size-control-md shrink-0 items-center justify-center rounded-lg border border-line-strong text-fg transition hover:border-brand disabled:cursor-not-allowed disabled:opacity-30";

type Direction = "up" | "down";

type MoveProps = {
  /** The row's name, said by each arrow. */
  label: string;
  isFirst: boolean;
  isLast: boolean;
  disabled?: boolean;
  onMove: (direction: Direction) => void;
};

/** The focus stays on the pressed arrow as the row travels; at an end of the list it passes to the other one. */
export function MoveButtons({ label, isFirst, isLast, disabled = false, onMove }: MoveProps) {
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  const pressed = useRef<Direction | null>(null);
  // Moving a row moves its DOM nodes, which drops the focus.
  useLayoutEffect(() => {
    const direction = pressed.current;
    if (!direction) return;
    pressed.current = null;
    const [same, other] = direction === "up" ? [up, down] : [down, up];
    (same.current?.disabled ? other : same).current?.focus();
  });
  if (isFirst && isLast) return null;
  const press = (direction: Direction) => {
    pressed.current = direction;
    onMove(direction);
  };
  return (
    <div className="flex items-center gap-1">
      <button ref={up} type="button" onClick={() => press("up")} disabled={disabled || isFirst} aria-label={`Pārvietot „${label}” uz augšu`} title="Uz augšu" className={cn(BUTTON_CLASS, isFirst && "invisible")}>
        <ArrowUp className="size-4" aria-hidden="true" />
      </button>
      <button ref={down} type="button" onClick={() => press("down")} disabled={disabled || isLast} aria-label={`Pārvietot „${label}” uz leju`} title="Uz leju" className={cn(BUTTON_CLASS, isLast && "invisible")}>
        <ArrowDown className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/** The number of an ordered row, at its left. */
export function PlaceNumber({ place }: { place: number }) {
  return <span className="inline-block min-w-6 tabular-nums text-fg-subtle">{place}.</span>;
}

/** Under a moved row's name: where it stood. */
export function MovedNote({ place, was }: { place: number; was: number }) {
  return place === was ? null : <span className="block text-xs font-normal text-fg-subtle">bija {was}.</span>;
}

/** The order of rows as moved by the arrows, not saved yet. `of(keys)` takes the rows as they stand now. */
export function useRowOrder() {
  const [moved, setMoved] = useState<string[] | null>(null);
  return {
    isMoved: moved !== null,
    reset: () => setMoved(null),
    of: (keys: readonly string[]) => {
      const order = shownOrder(moved, keys);
      const natural = keys.join();
      return {
        order,
        isReordered: order.join() !== natural,
        move: (key: string, direction: Direction) => {
          const next = movedKeys(order, key, direction);
          setMoved(next.join() === natural ? null : next);
        },
        placeOf: (key: string) => order.indexOf(key) + 1,
        originalPlaceOf: (key: string) => keys.indexOf(key) + 1,
      };
    },
  };
}
