"use client";

import type { RefObject } from "react";

import { prepareEventPreview } from "@/app/admin/(protected)/events/actions";
import { PagePreviewButton } from "@/components/admin/page-preview";
import { takePreviewFiles, withPreviewFiles } from "@/lib/page-preview";

/** `eventId` is null for a new event, a copy too. */
export function EventPreviewButton({ formRef, eventId }: { formRef: RefObject<HTMLFormElement | null>; eventId: number | null }) {
  return (
    <PagePreviewButton formRef={formRef} prepare={async (data, addressOf) => {
      const files = takePreviewFiles(data, "image", addressOf);
      const { problems, event, savedGallery, ...rest } = await prepareEventPreview(eventId, data);
      return { page: { kind: "event", event: withPreviewFiles(event, files, savedGallery), ...rest }, problems };
    }} />
  );
}
