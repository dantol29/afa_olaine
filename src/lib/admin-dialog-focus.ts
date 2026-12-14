// Where the focus of the admin's «Are you sure?» window starts, so that Enter does what the admin came to do: the
// action itself for a save or a creation, «Atcelt» where it takes something away for good.

export function confirmFocus({ danger, irreversible, discards }: {
  danger?: boolean;
  irreversible?: string;
  /** The action throws something away (typed edits, deleted rows) without looking like a danger. */
  discards?: boolean;
}): "confirm" | "cancel" {
  return danger || irreversible || discards ? "cancel" : "confirm";
}
