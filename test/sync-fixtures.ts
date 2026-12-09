import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Invented pages that copy the markup of the real ones (fictional clubs and people); see test/fixtures/sync/README.md.
const FIXTURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/sync");

export function readSyncFixture(name: string): string {
  return readFileSync(path.join(FIXTURE_DIR, name), "utf8");
}

/** The stage number and club number of the invented team pages. */
export const TEAM = { cid: "5001", clubId: "1001" };
export const TEAM_PAGE_URL = "https://lff.lv/klubi/fk-piemers-1001/?cid=5001";
