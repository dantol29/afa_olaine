// The translation of AFA's old database (schema 0.1.5) to schema 1.0.0 (technical plan 4.1а). Runs as one bundled
// file under bare Node (npm run build:translate); see scripts/translate/safety.mjs for what it checks first.
//
//   check     --role test|local --database <file> [--answers <file>] [--questions-out <file>] [--reference-out <file>]
//             Reads only. Recognises the schema, recomputes the owner's questions and, with --answers, checks that the
//             answers file answers exactly these questions; summarises the reference the translation is reconciled
//             against (reference.mjs). --questions-out writes the questions as an answers file to fill in,
//             --reference-out the whole reference.
//   translate --role test|local --database <file> --answers <file> --report-out <file>
//             The same checks with answers required, all inside one write transaction, then the translation
//             (plan.mjs → write.mjs), the reconciliation (reconcile.mjs) and the version mark; any failure rolls back
//             and leaves the old database as it was. The report (pairs of numbers, losses for the owner) is written
//             after the commit; its losses are also kept in the migration's journal row.
//
// Prints a JSON report; exit code 0 when everything checks out, 1 when refused.

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { SCHEMA_VERSION } from "@olaine/database-1.0.0/schema-sql";

import { Refused, sha256 } from "../db-ops.mjs";
import { recogniseSchema } from "./old-schema.mjs";
import { planTranslation, PlanRefused } from "./plan.mjs";
import { reconcile } from "./reconcile.mjs";
import { buildReference, summariseReference } from "./reference.mjs";
import { answersTemplate, buildQuestions, findAnswerProblems } from "./questions.mjs";
import { findCopyOfTarget, outputProblem, resolveTarget } from "./safety.mjs";
import { describeSchema } from "./schema-source.mjs";
import { abandonTranslation, applyTranslation, beginTranslation, commitTranslation } from "./write.mjs";

export const COMMANDS = Object.freeze(["check", "translate"]);

function readAnswers(file) {
  if (!existsSync(file)) throw new Refused([`No answers file at ${file}.`]);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Refused([`The answers file ${file} is not valid JSON: ${error.message}`]);
  }
}

/** The checks every command makes on an open handle: copy, schema, questions, answers, reference. */
function checkDatabase(handle, { paths, target, answers, cwd, command }) {
  const copy = findCopyOfTarget({ paths, target });
  const report = {
    command,
    role: paths.role,
    database: { path: target, size: statSync(target).size, sha256: sha256(target) },
    copy: copy ? { set: copy.set, folder: copy.folder } : null,
    schema: describeSchema(),
  };
  const recognised = recogniseSchema(handle);
  if (recognised.kind !== "old") throw new Refused(recognised.problems);
  const questions = buildQuestions(handle);
  const reference = buildReference(handle);
  report.questions = questions;
  report.reference = summariseReference(reference);
  let answersFile = null;
  if (answers) {
    const file = path.resolve(cwd, answers);
    answersFile = readAnswers(file);
    const problems = findAnswerProblems(questions, answersFile);
    if (problems.length > 0) throw new Refused([`The answers in ${file} do not apply to this database:`, ...problems]);
    report.answers = { file, sha256: sha256(file) };
  }
  return { report, questions, reference, answersFile };
}

/**
 * The translation itself, in one transaction on one connection: the checks run again under the write lock, so the
 * database cannot change between the copy check and the first write. Any failure rolls back.
 */
function translate(target, context, { now, hooks }) {
  const handle = new DatabaseSync(target);
  let committed = false;
  try {
    beginTranslation(handle);
    const { report, reference, answersFile } = checkDatabase(handle, context);
    let plan;
    try {
      plan = planTranslation(handle, answersFile, {
        now, audit: { database: report.database.sha256, copy: report.copy?.set ?? null, answers: report.answers.sha256 },
      });
    } catch (error) {
      if (error instanceof PlanRefused) throw new Refused(["Values that cannot be carried over:", ...error.problems]);
      throw error;
    }
    applyTranslation(handle, plan, { hooks });
    const problems = reconcile(handle, { reference, answersFile, pairs: plan.pairs, losses: plan.losses });
    if (problems.length > 0) throw new Refused(["The translated database does not match the old one; rolled back:", ...problems]);
    commitTranslation(handle, SCHEMA_VERSION);
    committed = true;
    report.translated = {
      tables: Object.fromEntries(Object.entries(plan.rows).map(([table, rows]) => [table, rows.length])),
      counters: plan.counters, pairs: plan.pairs, losses: plan.losses,
    };
    return report;
  } catch (error) {
    abandonTranslation(handle);
    if (committed || error instanceof Refused) throw error;
    // Anything else before the commit (a broken reference, a failed insert) is a refusal too: nothing was kept.
    throw new Refused([`The translation failed and was rolled back: ${error.message}`]);
  } finally {
    handle.close();
  }
}

/** A failure after the commit: the database is translated, only the report is missing. */
export class TranslatedButIncomplete extends Error {}

/**
 * Runs a command. Returns the report; throws Refused when a check fails, with the database unchanged. `check` only
 * reads; `translate` writes the database, then its report (--report-out). Output files are never replaced.
 */
export function runTranslate({
  command, role, database, answers, questionsOut, referenceOut, reportOut,
  env = process.env, home = os.homedir(), cwd = process.cwd(), now = Date.now(), hooks,
}) {
  if (!COMMANDS.includes(command)) throw new Refused([`Unknown command "${command}". Use: ${COMMANDS.join(", ")}.`]);
  const { paths, target } = resolveTarget({ role, database, env, home, cwd });
  if (command === "translate" && !answers) throw new Refused(["The translation needs the owner's answers: --answers <file> (product plan §8)."]);
  if (command === "translate" && !reportOut) throw new Refused(["The translation needs a place for its report: --report-out <file>."]);
  const outputs = (command === "translate" ? [reportOut] : [questionsOut, referenceOut]).filter(Boolean).map((file) => path.resolve(cwd, file));
  for (const file of outputs) {
    const problem = outputProblem(file, paths) ?? (existsSync(file) ? `${file} already exists; it is never replaced.` : null);
    if (problem) throw new Refused([problem]);
  }
  const write = (file, content) => writeFileSync(path.resolve(cwd, file), `${JSON.stringify(content, null, 2)}\n`, { flag: "wx" });
  const context = { paths, target, answers, cwd, command };

  if (command === "translate") {
    const report = translate(target, context, { now, hooks });
    try {
      report.after = { size: statSync(target).size, sha256: sha256(target) };
      write(reportOut, report);
    } catch (error) {
      throw new TranslatedButIncomplete(`The database was translated (version mark ${SCHEMA_VERSION}), but the report could not be written: ${error.message}. `
        + "The losses for the owner are in the migration's row of audit_log.");
    }
    report.reportFile = path.resolve(cwd, reportOut);
    return report;
  }

  const handle = new DatabaseSync(target, { readOnly: true });
  let checked;
  try {
    checked = checkDatabase(handle, context);
  } finally {
    handle.close();
  }
  const { report, questions, reference } = checked;
  if (questionsOut) {
    write(questionsOut, answersTemplate(questions));
    report.questionsFile = path.resolve(cwd, questionsOut);
  }
  if (referenceOut) {
    write(referenceOut, reference);
    report.referenceFile = path.resolve(cwd, referenceOut);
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
      referenceOut: optionValue(argv, "--reference-out"),
      reportOut: optionValue(argv, "--report-out"),
    });
    console.log(JSON.stringify(report, null, 2));
    if (report.translated) {
      console.error(`Translated to schema 1.0.0 and reconciled; ${report.translated.losses.length} loss(es) for the owner. Report: ${report.reportFile}.`);
    } else {
      console.error(`Checks passed: ${report.questions.length} question(s)${report.answers ? ", answers apply" : ""}, `
        + `${report.reference.unrecognised} value(s) for the owner to look at. The database was only read.`);
    }
    return 0;
  } catch (error) {
    if (error instanceof TranslatedButIncomplete) {
      console.error(error.message);
      return 1;
    }
    if (error instanceof Refused) {
      console.error(`Refused, the database was not changed:\n${error.problems.map((problem) => `  - ${problem}`).join("\n")}`);
      return 1;
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
