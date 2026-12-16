// What went wrong with a load, so it is not read past: a failed or partial connection, the whole load, the letter.
export function RunAlert({ children }: { children: React.ReactNode }) {
  return <span className="mt-1 block w-fit max-w-full break-words rounded-lg bg-warning-soft px-3 py-1.5 text-sm font-semibold text-warning">⚠ {children}</span>;
}
