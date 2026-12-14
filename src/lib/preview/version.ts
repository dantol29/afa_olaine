// The version of a preview row: a short fingerprint of everything the admin saw when answering (the row's text and
// its candidates with what the database held about them). The save rebuilds the row from the database inside its
// transaction and compares fingerprints: a difference means the answer was given on an outdated basis. Pure, with no
// Node imports, so the browser bundle may import the preview modules' types and helpers alongside it.

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
// Two independent 32-bit passes (the second over the reversed text) make an accidental equal fingerprint of two
// different bases practically impossible for the few dozen rows of one preview.
const HEX_RADIX = 16;
const HASH_WIDTH = 8;

function fnv1a(text: string): string {
  let hash = FNV_OFFSET;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash.toString(HEX_RADIX).padStart(HASH_WIDTH, "0");
}

/** A stable fingerprint of a JSON-serialisable value; keys are written in the order the caller builds them. */
export function versionOf(value: unknown): string {
  const text = JSON.stringify(value);
  return `${fnv1a(text)}${fnv1a([...text].reverse().join(""))}`;
}
