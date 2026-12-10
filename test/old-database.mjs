// A database of AFA's old schema (0.1.5 plus the futsal column) with invented data, and owner's answers for its
// translation, shared by the translation tests and the tests of the database commands. Plain JavaScript and node:
// built-ins only, so .mjs tests import it as is.
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { answersTemplate } from "../scripts/translate/questions.mjs";

export const OLD_SCHEMA_SQL = readFileSync(fileURLToPath(new URL("./fixtures/schema-0.1.5.sql", import.meta.url)), "utf8");

/** A database of the old schema as production has it: 0.1.5 plus the futsal column, a futsal team and two coaches. */
export function createOldDatabase(file) {
  const database = new DatabaseSync(file);
  database.exec(OLD_SCHEMA_SQL);
  database.exec(`
    ALTER TABLE site_settings ADD COLUMN futsal_description TEXT;
    INSERT INTO teams (id, name, is_main, is_futsal, sort, created_at) VALUES (3, 'Example Futsal', 0, 1, 2, 1767225600000);
    INSERT INTO coaches (id, name, position, license, authority, created_at) VALUES (1, 'Example Head Coach', 'Galvenais treneris', 'UEFA A', 'LFF', 1767225600000),
      (2, 'Example Goalkeeping Coach', 'Treneris', 'UEFA C', 'LFF', 1767225600000);
    INSERT INTO coach_teams (coach_id, team_id) VALUES (1, 1);
    -- The old admin stores dates of birth as DD.MM.YYYY. (src/lib/birthdate.ts); the shared fixture has ISO dates.
    UPDATE players SET birthdate = '01.01.2000.' WHERE id = 1;
    UPDATE players SET birthdate = '01.05.2011.' WHERE id = 2;
    INSERT INTO site_settings (id, legal_name, legal_address, reg_nr, bank_name, bank_account, bank_code, stadium_address, phone, email,
      sakumlapas_atteli, futsal_description, updated_at)
      VALUES (1, 'Example Club', 'Example Street 1', '40000000000', 'Example Bank', 'LV00EXMP0000000000000', 'EXMPLV2X', 'Example Stadium',
      '+371 20000000', 'club@example.lv', NULL, '', 1767225600000);
  `);
  database.close();
}

/** A new folder under the system temporary folder, by its real path. */
export function scratch(prefix) {
  return realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
}

/** Answers to every question of the translation: men's teams, the first team main, seasons "2026" and "2026/27". */
export function filledAnswers(questions) {
  const template = answersTemplate(questions);
  for (const question of template.questions) {
    if (question.kind === "team-gender") question.answer = "male";
    if (question.kind === "main-team") question.answer = question.input.teams[0]?.id ?? "none";
    if (question.kind === "coach-without-team") question.answer = "whole-club";
    if (question.kind === "seasons") {
      question.answer = { football: { create: ["2026"], current: "2026", rosters: "2026" }, futsal: { create: ["2026/27"], current: "2026/27", rosters: "2026/27" } };
    }
  }
  return template;
}
