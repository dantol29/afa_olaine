// The admin's one confirmation after a save. A save that stays on the page announces it from the browser
// (components/admin/saved-notice.tsx); a save that redirects carries the mark in the address, so only the success
// path of an action can show it (a redirect to the login screen cannot).

export const SAVED_PARAM = "saglabats";
export const SAVED_TEXT = "Saglabāts.";
export const DELETED_TEXT = "Dzēsts.";
const DELETED_MARK = "dzests";

/** The address to redirect to after a successful save. */
export function savedHref(path: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}${SAVED_PARAM}=1`;
}

/** The address to redirect to after a delete from the record's own card. */
export function deletedHref(path: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}${SAVED_PARAM}=${DELETED_MARK}`;
}

/** What the mark in the address says. */
export const savedMarkText = (mark: string | null): string => (mark === DELETED_MARK ? DELETED_TEXT : SAVED_TEXT);
