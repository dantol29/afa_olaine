// The answer of /admin/menu-counts, shared by the server and the menu in the browser.

export type MenuCounts = {
  /** Records of each list screen, by the last part of its address ("vietas"). */
  lists: Record<string, number>;
  /** The games list stops at its limit; the number is then shown as "300+". */
  areGamesCapped: boolean;
  questions: number;
  suggestions: number;
  /** Warnings of the home that wait for the admin. */
  urgent: number;
  loadFailed: boolean;
};

export const MENU_COUNTS_PATH = "/admin/menu-counts";

/** A new value on every server render: after a save the menu reads its numbers again. */
export function renderStamp(): number {
  return Date.now();
}
