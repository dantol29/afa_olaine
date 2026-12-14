"use client";

import type { ReactNode } from "react";

import { ListOrderEditor } from "@/components/admin/list-order";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { draftSeasonLines, type SeasonCircle } from "@/lib/list-order-previews";

import { saveSeasonPlaces } from "./actions";

/** The arrows of Sezonas; the window also says which seasons become drafts or stop being ones. */
export function SeasonsOrder({ version, circles, children }: { version: string; circles: SeasonCircle[]; children: ReactNode }) {
  return (
    <ListOrderEditor
      formId="seasons-order"
      title="Saglabāt sezonu secību?"
      action={saveSeasonPlaces}
      version={version}
      effects={[TABLE_EFFECTS.seasons]}
      warnings={(orders) => draftSeasonLines(circles, orders)}
    >
      {children}
    </ListOrderEditor>
  );
}
