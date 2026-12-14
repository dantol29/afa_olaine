import type { ComponentProps } from "react";

import { AdminLink } from "@/components/admin/admin-link";
import { cn } from "@/lib/utils";

// A link in the admin's content (a record's name in a list, "Atvērt spēli", a link inside a sentence): underlined
// always, not only under the pointer. Menus, tabs and button-shaped links are not text links and use AdminLink.

/** For a plain `<a>` (an address outside the admin). */
export const TEXT_LINK_CLASS = "underline decoration-1 underline-offset-4 hover:decoration-2";

export function TextLink({ className, ...props }: ComponentProps<typeof AdminLink>) {
  return <AdminLink {...props} className={cn(TEXT_LINK_CLASS, className)} />;
}
