// The translation of AFA's old database (schema 0.1.5) to schema 1.0.0 (technical plan 4.1а). Runs as one bundled
// file under bare Node (npm run build:translate); see scripts/translate/safety.mjs for what it checks first.
//
//   check     --role test|local --database <file> [--answers <file>] [--questions-out <file>]
//             Reads only. Recognises the schema, recomputes the owner's questions and, with --answers, checks that the
//             answers file answers exactly these questions. --questions-out writes the questions as an answers file
//             to fill in.
//   translate --role test|local --database <file> --answers <file>
//             The same checks with answers required; the translation itself follows in a later task.
//
// Prints a JSON report; exit code 0 when everything checks out, 1 when refused.

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { Refused, sha256 } from "../db-ops.mjs";
import { recogniseSchema } from "./old-schema.mjs";
import { answersTemplate, buildQuestions, findAnswerProblems } from "./questions.mjs";
import { findCopyOfTarget, outputProblem, resolveTarget } from "./safety.mjs";
import { describeSchema } from "./schema-source.mjs";

export const COMMANDS = Object.freeze(["check", "translate"]);

function readAnswers(file) {
  if (!existsSync(file)) throw new Refused([`No answers file at ${file}.`]);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Refused([`The answers file ${file} is not valid JSON: ${error.message}`]);
  }
}

/**
 * Runs a command. Returns the report; throws Refused when a check fails. Nothing is written to the database; the only
 * file written is the questions file (--questions-out), after every check passed.
 */
export function runTranslate({ command, role, database, answers, questionsOut, env = process.env, home = os.homedir(), cwd = process.cwd() }) {
  if (!COMMANDS.includes(command)) throw new Refused([`Unknown command "${command}". Use: ${COMMANDS.join(", ")}.`]);
  const { paths, target } = resolveTarget({ role, database, env, home, cwd });
  if (questionsOut) {
    const problem = outputProblem(path.resolve(cwd, questionsOut), paths);
    if (problem) throw new Refused([problem]);
  }
  if (command === "translate" && !answers) throw new Refused(["The translation needs the owner's answers: --answers <file> (product plan §8)."]);
  const copy = findCopyOfTarget({ paths, target });

  const report = {
    command,
    role: paths.role,
    database: { path: target, size: statSync(target).size, sha256: sha256(target) },
    copy: copy ? { set: copy.set, folder: copy.folder } : null,
    schema: describeSchema(),
  };
  const handle = new DatabaseSync(target, { readOnly: true });
  let questions;
  try {
    const recognised = recogniseSchema(handle);
    if (recognised.kind !== "old") throw new Refused(recognised.problems);
    questions = buildQuestions(handle);
  } finally {
    handle.close();
  }
  report.questions = questions;

  if (answers) {
    const answersFile = path.resolve(cwd, answers);
    const problems = findAnswerProblems(questions, readAnswers(answersFile));
    if (problems.length > 0) throw new Refused([`The answers in ${answersFile} do not apply to this database:`, ...problems]);
    report.answers = { file: answersFile, sha256: sha256(answersFile) };
  }
  if (command === "translate") {
    throw new Refused(["All checks passed, but the translation itself is not implemented yet; nothing was changed."]);
  }
  if (questionsOut) {
    const file = path.resolve(cwd, questionsOut);
    if (existsSync(file)) throw new Refused([`${file} already exists; it is never replaced.`]);
    writeFileSync(file, `${JSON.stringify(answersTemplate(questions), null, 2)}\n`, { flag: "wx" });
    report.questionsFile = file;
  }
  return report;
}

function optionValue(args, name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

export function main(argv) {
  const [command] = argv;
  try {
    const report = runTranslate({
      command,
      role: optionValue(argv, "--role"),
      database: optionValue(argv, "--database"),
      answers: optionValue(argv, "--answers"),
      questionsOut: optionValue(argv, "--questions-out"),
    });
    console.log(JSON.stringify(report, null, 2));
    console.error(`Checks passed: ${report.questions.length} question(s)${report.answers ? ", answers apply" : ""}. The database was only read.`);
    return 0;
  } catch (error) {
    if (error instanceof Refused) {
      console.error(`Refused, nothing was changed:\n${error.problems.map((problem) => `  - ${problem}`).join("\n")}`);
      return 1;
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
