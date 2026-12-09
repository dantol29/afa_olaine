import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseLffTeamLink } from "./link";

describe("parseLffTeamLink", () => {
  test("reads the stage and club numbers of a team page link", () => {
    assert.deepEqual(parseLffTeamLink("https://lff.lv/klubi/fk-piemers-1001/?cid=5001"), { cid: "5001", clubId: "1001" });
  });

  test("accepts www, extra query parameters and a missing trailing slash", () => {
    assert.deepEqual(parseLffTeamLink("https://www.lff.lv/klubi/fk-piemers-1001?x=1&cid=5001"), { cid: "5001", clubId: "1001" });
  });

  test("a link without the stage number is not a team page link", () => {
    assert.equal(parseLffTeamLink("https://lff.lv/klubi/fk-piemers-1001/"), null);
  });

  test("a tournament page link is not a team page link", () => {
    assert.equal(parseLffTeamLink("https://lff.lv/sacensibas/viriesi/parauga-liga/?cid=5001"), null);
  });

  test("a game link is not a team page link", () => {
    assert.equal(parseLffTeamLink("https://lff.lv/speles/fk-piemers-paraugs-united-9001/?cid=5001"), null);
  });

  test("another site or a plain http link is refused", () => {
    assert.equal(parseLffTeamLink("https://example.com/klubi/fk-piemers-1001/?cid=5001"), null);
    assert.equal(parseLffTeamLink("http://lff.lv/klubi/fk-piemers-1001/?cid=5001"), null);
  });

  test("text that is not a URL gives null instead of throwing", () => {
    assert.equal(parseLffTeamLink("not a link"), null);
    assert.equal(parseLffTeamLink(""), null);
  });

  test("a non-numeric stage number is refused", () => {
    assert.equal(parseLffTeamLink("https://lff.lv/klubi/fk-piemers-1001/?cid=abc"), null);
  });
});
