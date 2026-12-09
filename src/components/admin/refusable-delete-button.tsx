"use client";

import { Trash2 } from "lucide-react";
import { useActionState } from "react";

// The delete button of club records (sports, seasons, teams, people, roles). Such a record may be deleted only while
// nothing refers to it, so the server may refuse; the refusal (what refers to it, what to do instead) is shown next
// to the button instead of being lost.

type DeleteState = { error?: string } | undefined;

export function RefusableDeleteButton({
  action,
  confirmMessage,
}: {
  action: (prevState: DeleteState) => Promise<DeleteState>;
  confirmMessage: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);

  return (
    <form
      action={formAction}
      className="flex items-center justify-end gap-2"
      onSubmit={(event) => {
        if (!window.confirm(confirmMessage)) event.preventDefault();
      }}
    >
      {state?.error && <span role="alert" className="max-w-xs text-left text-xs font-semibold text-club-red">{state.error}</span>}
      <button
        type="submit"
        disabled={pending}
        aria-label="Dzēst"
        title="Dzēst"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-club-red transition hover:bg-club-red/10 disabled:opacity-50"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </form>
  );
}
