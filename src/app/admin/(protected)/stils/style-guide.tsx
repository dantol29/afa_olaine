"use client";

import { useRef, useState } from "react";

import { AdminDialog, PRIMARY_BUTTON, QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { MainChangeWarning } from "@/components/admin/main-change-warning";
import { announceSaved } from "@/components/admin/saved-notice";

import { StyleComponents } from "./style-components";
import { StyleControls } from "./style-controls";
import { StylePublic } from "./style-public";
import { StyleIdentity } from "./style-identity";
import { StyleTokens } from "./style-tokens";
import { UploadWindowSamples } from "./style-upload";

// The only live buttons of the page open the windows and the notice; all they do is close again.

export function StyleGuide() {
  const [open, setOpen] = useState<"confirm" | "window" | null>(null);
  const close = () => setOpen(null);
  // Pressing the notice button again stacks another one (the long one stays, the short ones go after 5 seconds).
  const shown = useRef(0);
  return (
    <>
      <StyleIdentity />
      <div data-guide="windows" className="mb-10 flex flex-wrap gap-3">
        <button type="button" data-guide-open="confirm" onClick={() => setOpen("confirm")} className={PRIMARY_BUTTON}>Atvērt apstiprinājuma logu</button>
        <button type="button" data-guide-open="window" onClick={() => setOpen("window")} className={QUIET_BUTTON}>Atvērt logu</button>
        <button type="button" onClick={() => { shown.current += 1; announceSaved(shown.current % 2 === 1 ? "Saglabāts. Tas ir tikai paraugs, nekas netika mainīts." : `Pievienots (${shown.current}).`); }} className={QUIET_BUTTON}>Parādīt paziņojumu (vairākas reizes: kaudze)</button>
        <UploadWindowSamples />
      </div>
      <ConfirmDialog
        open={open === "confirm"}
        title="Dzēst paraugu?"
        confirmLabel="Dzēst"
        pending={false}
        danger
        changes={[{ label: "Nosaukums", before: "Vecais", after: "Jaunais" }]}
        siteEffects={["Mājaslapā paraugs vairs nebūs redzams."]}
        irreversible="Atgriezt nevarēs."
        onConfirm={close}
        onClose={close}
      >
        {/* A window's own warning above the changes, e.g. the homepage's main championship changing. */}
        <MainChangeWarning change={{ from: "Parauga līga (2026)", to: "Parauga kauss (2026)" }} />
      </ConfirmDialog>
      <AdminDialog open={open === "window"} title="Parauga logs" onClose={close}>
        <p>Loga saturs.</p>
      </AdminDialog>
      <StyleControls />
      <StyleComponents />
      <StylePublic />
      {/* What the code uses, for whoever builds the site: every colour variable, icon, weight and divider. */}
      <details data-guide="technical" className="mb-10">
        <summary className="cursor-pointer border-b border-line-strong pb-2 text-lg font-extrabold text-fg">Tehniskais saraksts (krāsu mainīgie, ikonas, biezumi)</summary>
        <div className="mt-5"><StyleTokens /></div>
      </details>
    </>
  );
}
