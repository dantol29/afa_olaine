import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { nameKey, parseRoster, swapNameOrder } from "@/lib/player-import";

// Made-up names in the shapes coaches send.
const YEARS_LIST = `U12
Anna Ozola — 2015
Līga Kalniņa — 2016`;

const DATES_LIST = `Anna Ozola — 04.04.2015
Līga Kalniņa — 22.03.2016`;

const WHATSAPP_LIST = `[08/11/2026, 13:52:38] Jānis Treneris AFA Olaine: VĀRTSARGI
Pēteris Liepa Nr 1
Kārlis Andris Bērzs Nr 35
[08/11/2026, 13:56:52] Jānis Treneris AFA Olaine: AIZSARGI

Toms Egle Nr 3
Kristians Sergejs Ozols
Rihards Kļava

Ozols Nr 30   27.06.2006
Kļava.  24.01.2008
Edgars Priede - pussargs Nr 6`;

describe("parseRoster", () => {
  test("reads names with a year and finds the team heading", () => {
    const { lines, teamHint } = parseRoster(YEARS_LIST);
    assert.equal(teamHint, "U12");
    assert.deepEqual(lines.map((line) => [line.name, line.birthYear, line.birthdate]), [
      ["Anna Ozola", "2015", null],
      ["Līga Kalniņa", "2016", null],
    ]);
  });

  test("reads full dates into the stored form", () => {
    const { lines } = parseRoster(DATES_LIST);
    assert.deepEqual(lines.map((line) => [line.name, line.birthdate]), [
      ["Anna Ozola", "04.04.2015."],
      ["Līga Kalniņa", "22.03.2016."],
    ]);
  });

  test("drops the WhatsApp prefix, uses headings as positions and reads numbers", () => {
    const { lines } = parseRoster(WHATSAPP_LIST);
    const byName = new Map(lines.map((line) => [line.name, line]));
    assert.deepEqual(
      ["Pēteris Liepa", "Kārlis Andris Bērzs", "Toms Egle"].map((name) => [byName.get(name)?.position, byName.get(name)?.number]),
      [["Vārtsargs", 1], ["Vārtsargs", 35], ["Aizsargs", 3]],
    );
    // The message time is not a birthdate.
    assert.ok(lines.every((line) => line.birthdate !== "08.11.2026."));
    assert.equal(byName.get("Kristians Sergejs Ozols")?.number, null);
    assert.equal(byName.get("Ozols")?.birthdate, "27.06.2006.");
    assert.equal(byName.get("Ozols")?.number, 30);
    assert.equal(byName.get("Kļava")?.birthdate, "24.01.2008.");
  });

  test("reads a position written in the line", () => {
    const line = parseRoster(WHATSAPP_LIST).lines.find((item) => item.name === "Edgars Priede");
    assert.deepEqual([line?.position, line?.number], ["Pussargs", 6]);
  });

  test("accepts other date shapes and list numbering, and flags a date that does not exist", () => {
    const { lines } = parseRoster("1. Anna Ozola 2015-04-04\n2) Līga Kalniņa 27/06/2015\n🙂 Ieva Lapa #9 31.02.2015");
    assert.deepEqual(lines.map((line) => [line.name, line.birthdate, line.invalidDate, line.number]), [
      ["Anna Ozola", "04.04.2015.", null, null],
      ["Līga Kalniņa", "27.06.2015.", null, null],
      ["Ieva Lapa", null, "31.02.2015", 9],
    ]);
  });

  test("reads rows copied from a spreadsheet: number, name, English position, date", () => {
    const text = [
      "95\tBērziņš Jānis\tGoalkeeper\t2015-01-09",
      "36\tKalns Pēteris\tLeft offensive defender\t2015-05-05",
      "25\tLiepa Mārtiņš\tRight attacking midfielder\t2015-07-08",
      "7\tOzols Kārlis\tLeft wing offensive\t2015-10-18",
      "46\tEgle Rihards\tCentral striker\t2015-11-15",
    ].join("\n");
    assert.deepEqual(parseRoster(text).lines.map((line) => [line.number, line.name, line.position, line.birthdate]), [
      [95, "Bērziņš Jānis", "Vārtsargs", "09.01.2015."],
      [36, "Kalns Pēteris", "Aizsargs", "05.05.2015."],
      [25, "Liepa Mārtiņš", "Pussargs", "08.07.2015."],
      [7, "Ozols Kārlis", "Uzbrucējs", "18.10.2015."],
      [46, "Egle Rihards", "Uzbrucējs", "15.11.2015."],
    ]);
  });

  test("keeps a spreadsheet name cell that is not only position words", () => {
    const [line] = parseRoster("Wing Anna\t2015-04-04").lines;
    assert.deepEqual([line.name, line.position], ["Wing Anna", null]);
  });
});

describe("one line, one row", () => {
  test("never merges two lines with a name, even the same name or a surname of another line", () => {
    const { lines } = parseRoster(`${WHATSAPP_LIST}\nToms Egle Nr 30`);
    assert.equal(lines.filter((line) => nameKey(line.name) === nameKey("Toms Egle")).length, 2);
    const ozols = lines.find((line) => line.name === "Ozols");
    assert.ok(ozols);
    assert.deepEqual([ozols.birthdate, ozols.number], ["27.06.2006.", 30]);
  });

  test("a details line completes the name line right above it, without overwriting what it has", () => {
    const { lines } = parseRoster("Anna Ozola\n04.04.2015\nNr 7\n\nLīga Kalniņa Nr 5\nNr 8");
    assert.equal(lines.length, 2);
    assert.deepEqual([lines[0].birthdate, lines[0].number], ["04.04.2015.", 7]);
    assert.equal(lines[1].number, 5);
  });

  test("a details line after a heading or at the start belongs to nobody", () => {
    const { lines } = parseRoster("Nr 3\nAnna Ozola\nAIZSARGI\nNr 7");
    assert.equal(lines.length, 1);
    assert.equal(lines[0].number, null);
  });

  test("builds the same name key in any order", () => {
    assert.equal(nameKey("Černovs Kristians"), nameKey("kristians cernovs"));
  });
});

describe("entry documents", () => {
  const JELGAVA = "7\tAnna Ozola\t01.02.2012\tV\n8\tLīga Kalniņa\t03.04.2012\tP\n9. Marta Liepa 05.06.2012 U Nr 11";

  test("with the Jelgava flag the first number is the row, so the shirt number stays empty unless given apart", () => {
    const { lines } = parseRoster(JELGAVA, { positionLetters: true, firstNumberIsRow: true });
    assert.deepEqual(lines.map((line) => [line.name, line.birthdate, line.number, line.position]), [
      ["Anna Ozola", "01.02.2012.", null, "Vārtsargs"],
      ["Līga Kalniņa", "03.04.2012.", null, "Pussargs"],
      ["Marta Liepa", "05.06.2012.", 11, "Uzbrucējs"],
    ]);
  });

  test("without the flag a number cell is the shirt number and a lone letter is part of the name", () => {
    const [first] = parseRoster("7\tAnna Ozola\t01.02.2012").lines;
    assert.equal(first.number, 7);
    assert.equal(parseRoster("Anna Ozola V").lines[0].position, null);
  });

  test("a position letter never takes an initial with a dot", () => {
    const [line] = parseRoster("A. Ozols 01.02.2012 A", { positionLetters: true }).lines;
    assert.deepEqual([line.name, line.position], ["A Ozols", "Aizsargs"]);
  });
});

describe("surname first", () => {
  test("moves the first word to the end", () => {
    assert.equal(swapNameOrder("Ozola Anna"), "Anna Ozola");
    assert.equal(swapNameOrder("Bērziņš Jānis Pēteris"), "Jānis Pēteris Bērziņš");
  });

  test("leaves a one-word name and drops extra spaces", () => {
    assert.equal(swapNameOrder("Anna"), "Anna");
    assert.equal(swapNameOrder("  Ozola   Anna  "), "Anna Ozola");
  });

  test("applies to every parsed row only when asked", () => {
    const text = "Ozola Anna Nr 7\nKalniņa Līga";
    assert.deepEqual(parseRoster(text, { surnameFirst: true }).lines.map((line) => line.name), ["Anna Ozola", "Līga Kalniņa"]);
    assert.deepEqual(parseRoster(text).lines.map((line) => line.name), ["Ozola Anna", "Kalniņa Līga"]);
  });
});
