import { useState } from "react";

// The step between pressing a writing button and the write: what was asked about, and the window's state. The window
// closes by itself once the sending ends without a refusal; a refusal stays in it.

/** Said when the server's answer never arrived: the write may have happened, so a blind retry is not offered. */
export const NO_ANSWER_TEXT = "Atbilde nav saņemta: darbība, iespējams, tomēr izpildīta. Pārlādējiet lapu un pārbaudiet.";

export function useConfirmStep<Context>(pending: boolean, error: string | null | undefined) {
  const [asked, setAsked] = useState<Context | null>(null);
  // A refusal belongs to the window it was given in: an older one is not shown when the window opens again.
  const [answered, setAnswered] = useState(false);
  const [wasPending, setWasPending] = useState(pending);

  // Adjusted while rendering (not in an effect), so a finished save never shows one frame of the open window.
  if (wasPending !== pending) {
    setWasPending(pending);
    if (!pending && asked !== null) {
      if (error) setAnswered(true);
      else setAsked(null);
    }
  }

  const close = () => setAsked(null);
  const ask = (context: Context) => {
    setAnswered(false);
    setAsked(() => context);
  };
  return {
    asked,
    ask,
    close,
    dialogState: { open: asked !== null, pending, error: answered ? error ?? null : null, onClose: close },
  };
}
