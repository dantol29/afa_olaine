import type { ArticlePage } from "@/lib/jaunumi";
import { sanitizeRichText } from "@/lib/rich-text";

import { ArticleView } from "./article-view";

export function ArticlePageContent({ article }: { article: ArticlePage }) {
  return <ArticleView article={article} bodyHtml={sanitizeRichText(article.body)} />;
}
