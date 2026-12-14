"use client";

import type { RefObject } from "react";

import { prepareClubPagePreview } from "@/app/admin/(protected)/club-pages/actions";
import { PagePreviewButton } from "@/components/admin/page-preview";
import type { PagePhoto } from "@/lib/club-page-media";
import { readPreviewDraft } from "@/lib/club-page-preview";

export function ClubPagePreviewButton({ formRef, photos }: { formRef: RefObject<HTMLFormElement | null>; photos: readonly PagePhoto[] }) {
  return (
    <PagePreviewButton formRef={formRef} prepare={async (data, addressOf) => {
      const draft = readPreviewDraft(data, photos, addressOf);
      const { bodyHtml, actions, problems } = await prepareClubPagePreview(draft.body, draft.actionButtons);
      const media = { layout: draft.layout, photos: draft.photos, actions };
      return { page: { kind: "club", title: draft.title, description: draft.description, bodyHtml, media }, problems };
    }} />
  );
}
