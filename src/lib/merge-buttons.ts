// The two buttons of a merge window, «Pārbaudīt» and «Apvienot»: never both at work, as a check running beside a merge
// would read records that are being moved.

export function mergeButtonsDisabled({ canCheck, canMerge, checking, merging }: {
  canCheck: boolean; canMerge: boolean; checking: boolean; merging: boolean;
}): { check: boolean; merge: boolean } {
  const isBusy = checking || merging;
  return { check: isBusy || !canCheck, merge: isBusy || !canMerge };
}
