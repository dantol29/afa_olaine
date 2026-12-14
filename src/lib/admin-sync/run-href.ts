/** The page of one run; `sourceIds` are the connections it was started for, so those still waiting are shown too. */
export function runHref(runId: number, sourceIds: readonly number[] = []): string {
  return `/admin/ielade/parbaude?run=${runId}${sourceIds.length > 0 ? `&avoti=${sourceIds.join(".")}` : ""}`;
}

/** The connections named in a run page's address; anything else in it is ignored. */
export function sourceIdsOfHref(value: string | undefined): number[] {
  return (value ?? "").split(".").filter((part) => /^\d+$/.test(part)).map(Number);
}
