import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseSourceInput } from "@/lib/admin-input/sources";
import { parseViolaTournamentLink, readableLink, VIOLA_HOSTS } from "@/lib/sync/registry";

const host = "jelgavascempionats.jfcviola.lv";

const saved = (url: string) => {
  const form = new FormData();
  form.set("link:tournament", url);
  return parseSourceInput(form, "viola");
};
const loaded = (url: string) => readableLink({ type: "viola", links: { tournament: url } });

describe("a Viola link", () => {
  test("is taken only from a Viola host, over https, with its season; the form and the sync agree", () => {
    const cases: [url: string, taken: boolean][] = [
      [`https://${host}/kalendars/?season=9`, true],
      [`https://${host.toUpperCase()}/kalendars/?season=9`, true],
      [`http://${host}/kalendars/?season=9`, false],
      [`https://${host}/kalendars/`, false],
      ["https://example.com/kalendars/?season=9", false],
      [`https://${host}.example.com/?season=9`, false],
      [`https://other.${host}/?season=9`, false],
      [`https://${host}:8443/?season=9`, false],
      ["https://127.0.0.1/?season=9", false],
    ];
    for (const [url, taken] of cases) {
      assert.equal(!("error" in saved(url)), taken, `form: ${url}`);
      assert.equal(loaded(url) !== null, taken, `sync: ${url}`);
      assert.equal(parseViolaTournamentLink(url) !== null, taken, url);
    }
  });

  test("is refused with what is expected", () => {
    const answer = saved("https://example.com/?season=9");
    assert.ok("error" in answer);
    assert.match(answer.error ?? "", /Turnīra lapa.*jelgavascempionats\.jfcviola\.lv.*season=/);
    assert.deepEqual(VIOLA_HOSTS, [host]);
  });
});
