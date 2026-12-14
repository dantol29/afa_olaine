"use client";

import type { RefObject } from "react";

import { prepareArticlePreview } from "@/app/admin/(protected)/jaunumi/actions";
import { PagePreviewButton } from "@/components/admin/page-preview";
import { takePreviewFiles, withPreviewFiles } from "@/lib/page-preview";

/** `articleId` is null for a new article. */
export function ArticlePreviewButton({ formRef, articleId }: { formRef: RefObject<HTMLFormElement | null>; articleId: number | null }) {
  return (
    <PagePreviewButton formRef={formRef} prepare={async (data, addressOf) => {
      const files = takePreviewFiles(data, "image", addressOf);
      const { problems, article, savedGallery, ...rest } = await prepareArticlePreview(articleId, data);
      const shown = withPreviewFiles(article, files, savedGallery);
      return {
        page: { kind: "article", article: shown, ...rest },
        problems: shown.image ? problems : [...problems, "Attēls ir obligāts."],
      };
    }} />
  );
}
