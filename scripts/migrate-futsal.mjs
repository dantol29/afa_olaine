import "dotenv/config";
import { createClient } from "@libsql/client";

// The page description is specific to AFA.
const client = createClient({
  url: process.env.TURSO_DATABASE_URL ?? "file:./local.db",
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});

try {
  const transaction = await client.transaction("write");
  try {
    const settings = await transaction.execute("PRAGMA table_info(site_settings)");
    if (!settings.rows.some((column) => column.name === "futsal_description")) {
      await transaction.execute("ALTER TABLE site_settings ADD COLUMN futsal_description TEXT");
    }
    await transaction.commit();
    console.log("Futsal description field ready.");
  } finally {
    transaction.close();
  }
} finally {
  client.close();
}
