// What the hosting's error log may say about a failure of the sync: a failed query carries names and dates in its
// text, its parameters and its cause, so only the code or the kind goes out, never the object or a message.

const codeOf = (error: unknown): string | null => {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" ? code : null;
};

/** The error's code (or that of its cause: the database's own), else its class name. */
export function failureName(error: unknown): string {
  return codeOf(error) ?? codeOf((error as { cause?: unknown } | null)?.cause) ?? (error instanceof Error ? error.name : "unknown");
}
