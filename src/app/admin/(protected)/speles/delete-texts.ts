// What the game list and the game card say before a game is deleted. A game a source delivered under a number is
// remembered and not created again (sync/ignored-games.ts); a link without a number cannot be remembered, so a game
// that has one comes back at the next check (also when it has numbered links too).

/** `numbered` / `numberless`: the game has a source link with / without a number. */
export type GameOrigin = { numbered: boolean; numberless: boolean };

export const REMEMBERED_DELETE_TEXT = "Ielāde šo spēli vairs neveidos. Atgriezt var Ielāde → Ieteikumi → Dzēstās spēles. Ja spēle notika, labāk „Atcelta”.";
export const RETURNING_DELETE_TEXT = "Šo spēli ielādējis avots: izdzēsta tā atgriezīsies nākamajā pārbaudē, labāk to atzīmēt kā „Atcelta”.";
/** Added when a numbered game also has a link without a number: that link brings it back. */
export const PARTLY_RETURNING_TEXT = "Taču avots, kas spēli rāda bez numura, to atgriezīs nākamajā pārbaudē.";

/** The note beside the delete button; null for a game entered by hand. */
export function deleteNote(origin: GameOrigin): string | null {
  if (origin.numbered) return origin.numberless ? `${REMEMBERED_DELETE_TEXT} ${PARTLY_RETURNING_TEXT}` : REMEMBERED_DELETE_TEXT;
  return origin.numberless ? RETURNING_DELETE_TEXT : null;
}

/** The question of the browser's confirm. */
export function deleteConfirmText(title: string, origin: GameOrigin): string {
  const note = deleteNote(origin);
  if (origin.numbered) return `Spēli "${title}" ielādējis avots. ${note} Dzēst tomēr?`;
  if (origin.numberless) return `Spēli "${title}" ielādējis avots, un tā atgriezīsies nākamajā pārbaudē. Labāk to atzīmēt kā „Atcelta”. Dzēst tomēr?`;
  return `Dzēst spēli "${title}" ar tās protokolu?`;
}
