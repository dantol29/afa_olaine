const NBSP = " ";

/** A number ending a team name (" - 1", " 2"), before the dash between teams or at the end of the title. */
const TRAILING_NUMBER = /\s+(?:(-)\s+)?(\d+)(?=\s+—|$)/g;

/** Wrapping of a game title in a table cell: by words, a long word may still break rather than overflow. */
export const GAME_TITLE_WRAP_CLASS = "text-pretty break-words";

/**
 * Glues a team's number to the word before it with non-breaking spaces, so a line never ends with "AFA Olaine -"
 * and starts the next with a lone "1".
 */
export function keepNumberWithName(title: string): string {
  return title.replace(TRAILING_NUMBER, (_match, dash: string | undefined, digits: string) => `${NBSP}${dash ? `${dash}${NBSP}` : ""}${digits}`);
}
