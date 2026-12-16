import assert from "node:assert/strict";
import { test } from "node:test";

import {
  gameOpponentId, parseOpponentProtocol, serializeOpponentProtocol, usableOpponentProtocol, type OpponentProtocolData,
} from "@/lib/opponent-protocol";

const data: OpponentProtocolData = { version: 1, opponentId: 50, externalId: "9001", url: "https://lff.lv/speles/a/", players: [], coaches: [] };
const row = { data: serializeOpponentProtocol(data) };
const key = { opponentId: 50, externalId: "9001", url: data.url };

test("a record is used only for the same opponent, game number and page address", () => {
  assert.deepEqual(usableOpponentProtocol(row, key), data);
  assert.equal(usableOpponentProtocol(row, { ...key, opponentId: 51 }), null);
  assert.equal(usableOpponentProtocol(row, { ...key, opponentId: null }), null, "both sides ours");
  assert.equal(usableOpponentProtocol(row, { ...key, externalId: "9002" }), null);
  assert.equal(usableOpponentProtocol(row, { ...key, url: "https://lff.lv/speles/b/" }), null);
  assert.equal(usableOpponentProtocol({ data: null }, key), null);
  assert.equal(usableOpponentProtocol(null, key), null);
});

test("unreadable or other-version data is no data; swapping the sides keeps the opponent", () => {
  for (const text of ["", "{", "null", JSON.stringify({ ...data, version: 2 }), JSON.stringify({ ...data, players: null })]) {
    assert.equal(parseOpponentProtocol(text), null, text);
  }
  assert.equal(gameOpponentId({ homeOpponentId: 50, awayOpponentId: null }), gameOpponentId({ homeOpponentId: null, awayOpponentId: 50 }));
});
