// The owner's questions (product plan §8): data the old database does not hold and the translation must not guess.
// Each question carries the input values it is based on, read from the database. An answers file repeats the
// questions it answered; the translation recomputes them and refuses on any difference, so answers given for one
// database never apply to a database where a team was renamed, moved to futsal or a coach got a team. Data no
// question is based on (a game score, an article) may change freely.

import { SCHEMA_STATEMENTS } from "@olaine/database-1.0.0/schema-sql";

export const ANSWERS_FORMAT = 1;
export const SPORTS = Object.freeze(["football", "futsal"]);
export const COACH_WITHOUT_TEAM_ANSWERS = Object.freeze(["whole-club", "none"]);
/** The answer "this sport has no main team yet"; null always means "not answered". */
export const NO_MAIN_TEAM = "none";

/** Team genders allowed by schema 1.0.0, read from its CHECK constraint so the two never drift apart. */
export const TEAM_GENDERS = Object.freeze((() => {
  const teams = SCHEMA_STATEMENTS.find((statement) => statement.startsWith("CREATE TABLE `teams`"));
  const check = /"teams"\."gender" IN \(([^)]*)\)/.exec(teams ?? "");
  if (!check) throw new Error("Schema 1.0.0 has no gender check on teams; the translation cannot validate answers.");
  return [...check[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
})());

function sportOf(team) {
  return team.is_futsal ? "futsal" : "football";
}

/** The canonical questions for a database of the old schema, in a fixed order. */
export function buildQuestions(database) {
  const teams = database.prepare("SELECT id, name, is_main, is_futsal FROM teams ORDER BY id").all();
  const coachesWithoutTeam = database.prepare(
    "SELECT id, name, position FROM coaches WHERE id NOT IN (SELECT coach_id FROM coach_teams) ORDER BY id",
  ).all();
  return [
    ...teams.map((team) => ({
      id: `team-gender:${team.id}`,
      kind: "team-gender",
      input: { name: team.name, sport: sportOf(team), isMain: Boolean(team.is_main) },
    })),
    ...SPORTS.map((sport) => ({
      id: `main-team:${sport}`,
      kind: "main-team",
      input: { teams: teams.filter((team) => sportOf(team) === sport).map((team) => ({ id: team.id, name: team.name, isMain: Boolean(team.is_main) })) },
    })),
    { id: "seasons", kind: "seasons", input: { sports: [...SPORTS] } },
    ...coachesWithoutTeam.map((coach) => ({
      id: `coach-without-team:${coach.id}`,
      kind: "coach-without-team",
      input: { name: coach.name, position: coach.position },
    })),
  ];
}

/** JSON with sorted keys, so two inputs compare equal however their keys were written. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function isName(value) {
  return typeof value === "string" && value.trim() !== "";
}

/** Why an answer does not fit its question, or null. */
function answerProblem(question, answer) {
  switch (question.kind) {
    case "team-gender":
      return TEAM_GENDERS.includes(answer) ? null : `expected one of ${TEAM_GENDERS.join(", ")}`;
    case "main-team":
      if (answer === NO_MAIN_TEAM) return null;
      return question.input.teams.some((team) => team.id === answer) ? null : `expected the id of a team of this sport, or "${NO_MAIN_TEAM}"`;
    case "coach-without-team":
      return COACH_WITHOUT_TEAM_ANSWERS.includes(answer) ? null : `expected one of ${COACH_WITHOUT_TEAM_ANSWERS.join(", ")}`;
    case "seasons": {
      for (const sport of SPORTS) {
        const seasons = answer?.[sport];
        if (!seasons || !Array.isArray(seasons.create) || seasons.create.length === 0 || !seasons.create.every(isName)) {
          return `${sport}: "create" must list at least one season name`;
        }
        if (new Set(seasons.create).size !== seasons.create.length) return `${sport}: season names repeat`;
        if (!seasons.create.includes(seasons.current)) return `${sport}: "current" must be one of the created seasons`;
        if (!seasons.create.includes(seasons.rosters)) return `${sport}: "rosters" must be one of the created seasons`;
      }
      const extra = Object.keys(answer).filter((key) => !SPORTS.includes(key));
      return extra.length === 0 ? null : `unknown sport(s) ${extra.join(", ")}`;
    }
    default:
      return "unknown kind of question";
  }
}

/** The questions as a file for the owner to fill in: every answer null. */
export function answersTemplate(questions) {
  return { format: ANSWERS_FORMAT, questions: questions.map((question) => ({ ...question, answer: null })) };
}

/**
 * Every reason the answers file does not answer exactly these questions: a question added, removed or based on other
 * input values; an answer missing or not allowed. An empty list means the answers apply.
 */
export function findAnswerProblems(questions, answersFile) {
  if (answersFile?.format !== ANSWERS_FORMAT || !Array.isArray(answersFile.questions)) {
    return [`The answers file is not format ${ANSWERS_FORMAT} with a list of questions.`];
  }
  const problems = [];
  const answered = new Map();
  for (const entry of answersFile.questions) {
    if (answered.has(entry?.id)) problems.push(`Question ${entry.id} appears twice in the answers file.`);
    answered.set(entry?.id, entry);
  }
  for (const question of questions) {
    const entry = answered.get(question.id);
    if (!entry) {
      problems.push(`Question ${question.id} is new since the answers were given: ${canonical(question.input)}.`);
      continue;
    }
    if (entry.kind !== question.kind || canonical(entry.input) !== canonical(question.input)) {
      problems.push(`Question ${question.id} is based on other data now: answered for ${canonical(entry.input)}, the database has ${canonical(question.input)}.`);
      continue;
    }
    if (entry.answer === null || entry.answer === undefined) {
      problems.push(`Question ${question.id} has no answer.`);
      continue;
    }
    const problem = answerProblem(question, entry.answer);
    if (problem) problems.push(`Question ${question.id}: ${problem}.`);
  }
  const known = new Set(questions.map((question) => question.id));
  for (const id of answered.keys()) {
    if (!known.has(id)) problems.push(`Question ${id} in the answers file is no longer asked: the data it was based on is gone or changed.`);
  }
  return problems;
}
