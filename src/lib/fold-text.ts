/** Text as searching compares it: without letter case and Latvian (or any other) diacritics, so «vita» finds «Vitā».
 *  Both sides of a comparison go through it. SQLite's LIKE does neither for non-ASCII letters. */
export function foldText(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("lv");
}
