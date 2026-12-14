// The site's own sign-in on a database file, for the tests of scripts/admin-user.mjs. TypeScript on purpose: a .mjs
// test would load a second copy of drizzle, which the write layer does not recognise.
import { createDatabase } from "@olaine/database/client";

import { signIn } from "@/lib/admin-sign-in";

export async function signInOnFile(file: string, input: Parameters<typeof signIn>[1]) {
  const database = createDatabase({ url: `file:${file}` });
  try {
    return await signIn(database, input);
  } finally {
    database.$client.close();
  }
}
