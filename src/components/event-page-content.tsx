import type { EventPage } from "@/lib/event-page-server";
import { sanitizeRichText } from "@/lib/rich-text";

import { EventView } from "./event-view";

export function EventPageContent({ event }: { event: EventPage }) {
  return <EventView event={event} descriptionHtml={event.description ? sanitizeRichText(event.description) : null} />;
}
