import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

// The guard of the local samples script: its working copy is deleted and recreated, so it must never be, or sit in the
// folder of, the database it copies from. Compared by device and inode, not by spelling, so a symlink, a different
// letter case on a case-insensitive disk, or a hard link cannot get past it.

const sameEntry = (a: string, b: string) => {
  const first = statSync(a);
  const second = statSync(b);
  return first.dev === second.dev && first.ino === second.ino;
};

/** Why the scratch folder / working file may not be used with this source database, or null when they may. */
export function scratchRefusal(options: { from: string | null; scratch: string; workingFile: string }): string | null {
  const { from, scratch, workingFile } = options;
  if (from === null) return null;
  if (existsSync(scratch) && sameEntry(scratch, path.dirname(realpathSync(from)))) {
    return "the scratch folder holds the --from database: use another folder";
  }
  if (existsSync(workingFile) && sameEntry(workingFile, from)) return "the working file is the --from database: use another folder";
  return null;
}
