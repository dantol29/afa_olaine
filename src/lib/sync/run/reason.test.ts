import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { MAX_REASON_TEXT, reasonCodes, reasonKey, reasonText } from "@/lib/sync/run/reason";

const key = (text: string) => reasonKey(text);

describe("the code of a reason", () => {
  test("what a source page says and every number of entries stay out of it", () => {
    assert.equal(key("notThisPage season 2024≠9"), key("notThisPage season abcdef≠9"));
    assert.equal(key("lapa 1: notThisPage cid 5001≠5002"), key("lapa 2: notThisPage cid 77≠5002"));
    assert.equal(key("lapa 1: 3 nenolasīti ieraksti (unknownRow)"), key("lapa 2: 4 nenolasīti ieraksti (unknownRow)"));
    assert.equal(key("atkārtots numurs 9001"), key("atkārtots numurs 9002; atkārtots numurs 9003"));
    assert.equal(key("protokoli nav nolasīti: 3 (HTTP 404: 1, nolasīts daļēji: 2)"), key("protokoli nav nolasīti: 5 (HTTP 404: 4, nolasīts daļēji: 1)"));
    assert.equal(key("lapas 1 no 3; lapa 1: lapošana nav"), key("lapas 2 no 4; lapa 1: lapošana 3,3"));
    assert.equal(key("lapa 1: vēl 2 lapas bez saitēm"), key("lapa 1: vēl 5 lapas bez saitēm"));
    assert.equal(key("lapa 2 nav nolasīta: HTTP 503"), key("lapa 3 nav nolasīta: HTTP 503"));
    assert.equal(key("par daudz lapu: 21"), key("par daudz lapu: 40"));
  });

  test("what is a different failure has a different code", () => {
    assert.notEqual(key("saraksts nav nolasīts: HTTP 503"), key("saraksts nav nolasīts: HTTP 404"));
    assert.notEqual(key("1 nenolasīti ieraksti (unknownRow)"), key("1 nenolasīti ieraksti (unknownRow, unreadableScore)"));
    assert.notEqual(key("protokoli nav nolasīti: 1 (HTTP 404: 1)"), key("protokoli nav nolasīti: 1 (taimauts: 1)"));
    assert.notEqual(key("sastāvs nav nolasīts"), key("sastāvs nolasīts daļēji"));
  });
});

describe("the stored text of a reason", () => {
  test("a short one is the parts joined; a repeated part is told once", () => {
    assert.equal(reasonText(["a", "b", "a"]), "a; b");
  });

  test("a long one is cut to 200 characters and keeps the code of every part", () => {
    const parts = [1, 2, 3, 4, 5, 6].map((page) => `lapa ${page}: ${page} nenolasīti ieraksti (unknownResultMark, unknownRow)`);
    parts.push("sastāvs nolasīts daļēji", "mūsu komanda sarakstā nav atrasta");
    const text = reasonText(parts);
    assert.ok(text.length <= MAX_REASON_TEXT, `${text.length}: ${text}`);
    assert.deepEqual(reasonCodes(text), reasonCodes(parts.join("; ")));
  });

  test("one huge part is cut", () => {
    assert.equal(reasonText(["x".repeat(1000)]).length, MAX_REASON_TEXT);
  });
});

test("the season-year warning, said last, gives way to the reasons and is no code of its own", () => {
  const warning = "Brīdinājums: gads neatbilst sezonai „2027”, spēles: 2 (31.05.2026., 06.06.2026.)";
  const reasons = [`protokoli nav nolasīti: 2 (${"x".repeat(100)}: 2)`, "saraksts nolasīts daļēji"];
  assert.equal(reasonText([...reasons, warning]), reasonText(reasons));
  assert.deepEqual(reasonCodes(warning), []);
});
