/** A failed query's message lists its values, here a password hash, and the host logs it: only the cause goes on. */
export async function withoutQueryValues<Result>(write: () => Promise<Result>): Promise<Result> {
  try {
    return await write();
  } catch (error) {
    throw new Error("A write to admin_users failed.", { cause: error instanceof Error ? error.cause : undefined });
  }
}
