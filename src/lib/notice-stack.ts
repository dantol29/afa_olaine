// The admin's notices as a stack: the newest on top, the oldest at the bottom. Pure list functions, so the order and
// the limit can be tested without a browser (components/admin/saved-notice.tsx draws it).

export type Notice = { id: number; text: string };

/** More than this on screen at once would reach the top; the oldest ones are dropped first. */
export const MAX_NOTICES = 5;

/** The list with a new notice on top. The same text already on top is not added again (two saves a second apart). */
export function addNotice(notices: readonly Notice[], notice: Notice): Notice[] {
  if (notices[0]?.text === notice.text) return [...notices];
  return [notice, ...notices].slice(0, MAX_NOTICES);
}

/** The list without one notice; the others keep their order and so move down into its place. */
export function removeNotice(notices: readonly Notice[], id: number): Notice[] {
  return notices.filter((notice) => notice.id !== id);
}
