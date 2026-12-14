// Pure, so the screens' labels and the lock agree on when a run still "goes on".

/** A run may write for an hour from its start; a row still "running" after that was cut off. */
export const WRITE_RIGHT_MS = 60 * 60 * 1000;

/** Pause between two requests of one run, so the source is not loaded by the sync: about what one page takes. */
export const POLITE_DELAY_SECONDS = 1;
