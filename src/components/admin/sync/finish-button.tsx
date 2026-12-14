"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { finishWarning } from "@/lib/admin-sync/connect-steps";

// «Pabeigt» of the connect steps' last list. A button, not a link: a link would also be held by the leave warning, and
// the admin would be asked twice. Moving by the router passes both that warning and the browser's own.

export function FinishButton({ href, left, unsaved, disabled }: { href: string; left: number; unsaved: number; disabled: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const warning = finishWarning(left, unsaved);
  const finish = () => router.push(href);

  return (
    <div>
      <button
        type="button" disabled={disabled} onClick={() => (warning ? setAsking(true) : finish())}
        className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
      >
        Pabeigt
      </button>
      <ConfirmDialog
        open={asking} pending={false} title="Pabeigt pieslēgšanu?" confirmLabel="Pabeigt" discards={unsaved > 0}
        onConfirm={() => { setAsking(false); finish(); }} onClose={() => setAsking(false)}
      >
        {warning?.left && <p>{warning.left}</p>}
        {warning?.unsaved && <p className="font-semibold text-club-red">{warning.unsaved}</p>}
      </ConfirmDialog>
    </div>
  );
}
