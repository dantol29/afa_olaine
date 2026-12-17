import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import ts from "typescript";

// Server Actions are public POST endpoints and the proxy only checks the cookie's signature (src/lib/admin-session.ts),
// so every admin action, page and route handler must call its guard before it does anything else. This table says which
// guard each one needs; a file or an exception that is not here fails the test.

const SOURCE_ROOT = path.join(process.cwd(), "src");
const GUARD_MODULE = "@/lib/admin-session";

type Guard = "requireAdmin" | "requireOwner" | "requirePasswordAccess";
/** A function that works without a guard, with the reason. */
type Open = { open: string };
/** One guard for every exported function of the file, or one entry per exported function. */
type Rule = Guard | Record<string, Guard | Open>;

const ADMIN = "requireAdmin";
const OWNER = "requireOwner";

/** Paths are relative to src/app/admin/. */
const REQUIRED: Record<string, Rule> = {
  "(protected)/cempionati/[id]/page.tsx": ADMIN,
  "(protected)/cempionati/actions.ts": ADMIN,
  "(protected)/cempionati/dati/page.tsx": ADMIN,
  "(protected)/cempionati/dati/csv/route.ts": { GET: OWNER, HEAD: { open: "answers 405 and reads nothing" } },
  "(protected)/cempionati/page.tsx": ADMIN,
  "(protected)/cempionati/pieteikums/[id]/page.tsx": ADMIN,
  "(protected)/cempionati/pieteikums/[id]/statistika/csv/route.ts": { GET: OWNER, HEAD: { open: "answers 405 and reads nothing" } },
  "(protected)/cempionati/pieteikums/[id]/statistika/[playerId]/csv/route.ts": { GET: OWNER, HEAD: { open: "answers 405 and reads nothing" } },
  "(protected)/cempionati/pieteikums/[id]/statistika/page.tsx": ADMIN,
  "(protected)/cempionati/pieteikums/[id]/statistika/[playerId]/page.tsx": ADMIN,
  "(protected)/cempionati/pieteikums/[id]/tabula/page.tsx": ADMIN,
  "(protected)/club-pages/[id]/page.tsx": ADMIN,
  "(protected)/club-pages/actions.ts": ADMIN,
  "(protected)/club-pages/page.tsx": ADMIN,
  "(protected)/diagnostika/lejupielade/route.ts": { GET: OWNER, HEAD: { open: "answers 405 and reads nothing" } },
  "(protected)/diagnostika/page.tsx": OWNER,
  "(protected)/events/[id]/page.tsx": ADMIN,
  "(protected)/events/actions.ts": ADMIN,
  "(protected)/events/page.tsx": ADMIN,
  "(protected)/foto/actions.ts": OWNER,
  "(protected)/foto/page.tsx": OWNER,
  "(protected)/ielade/actions.ts": ADMIN,
  "(protected)/ielade/ieteikumi/page.tsx": ADMIN,
  "(protected)/ielade/page.tsx": ADMIN,
  "(protected)/ielade/parbaude/avots/[id]/page.tsx": ADMIN,
  "(protected)/ielade/parbaude/page.tsx": ADMIN,
  "(protected)/ielade/pieprasijumi/page.tsx": ADMIN,
  "(protected)/ielade/pieslegt/[id]/page.tsx": ADMIN,
  "(protected)/ielade/vesture/page.tsx": ADMIN,
  "(protected)/jaunumi/[id]/page.tsx": ADMIN,
  "(protected)/jaunumi/actions.ts": ADMIN,
  "(protected)/jaunumi/page.tsx": ADMIN,
  "(protected)/komandas/[id]/page.tsx": ADMIN,
  "(protected)/komandas/actions.ts": ADMIN,
  "(protected)/komandas/page.tsx": ADMIN,
  "(protected)/lietotaji/[id]/page.tsx": OWNER,
  "(protected)/lietotaji/actions.ts": OWNER,
  "(protected)/lietotaji/page.tsx": OWNER,
  "(protected)/menu-counts/route.ts": ADMIN,
  "(protected)/page.tsx": ADMIN,
  "(protected)/partners/[id]/page.tsx": ADMIN,
  "(protected)/partners/actions.ts": ADMIN,
  "(protected)/partners/page.tsx": ADMIN,
  "(protected)/pretinieki/[id]/page.tsx": ADMIN,
  "(protected)/pretinieki/actions.ts": ADMIN,
  "(protected)/pretinieki/page.tsx": ADMIN,
  "(protected)/sezonas/actions.ts": ADMIN,
  "(protected)/sezonas/page.tsx": ADMIN,
  "(protected)/sezonas/sezona/[id]/page.tsx": ADMIN,
  "(protected)/sezonas/veids/[id]/jauna-sezona/page.tsx": ADMIN,
  "(protected)/sezonas/veids/[id]/page.tsx": ADMIN,
  "(protected)/site-settings/actions.ts": ADMIN,
  "(protected)/site-settings/page.tsx": ADMIN,
  "(protected)/speles/[id]/page.tsx": ADMIN,
  "(protected)/speles/actions.ts": ADMIN,
  "(protected)/speles/page.tsx": ADMIN,
  "(protected)/statistika/page.tsx": ADMIN,
  "(protected)/statistika/csv/route.ts": { GET: OWNER, HEAD: { open: "answers 405 and reads nothing" } },
  "(protected)/speletaji/[id]/statistika/csv/route.ts": { GET: OWNER, HEAD: { open: "answers 405 and reads nothing" } },
  "(protected)/speletaji/[id]/apvienot/page.tsx": ADMIN,
  "(protected)/speletaji/[id]/page.tsx": ADMIN,
  "(protected)/speletaji/actions.ts": ADMIN,
  "(protected)/speletaji/page.tsx": ADMIN,
  "(protected)/stils/page.tsx": OWNER,
  "(protected)/vadiba/[id]/page.tsx": ADMIN,
  "(protected)/vadiba/actions.ts": ADMIN,
  "(protected)/vadiba/page.tsx": ADMIN,
  "(protected)/venue-actions.ts": ADMIN,
  "(protected)/vietas/[id]/page.tsx": ADMIN,
  "(protected)/vietas/actions.ts": ADMIN,
  "(protected)/vietas/page.tsx": ADMIN,
  "(protected)/zurnals/page.tsx": ADMIN,
  "beigt-sesiju/route.ts": { GET: { open: "removes the cookie of a session that no longer passes any guard" } },
  "login/actions.ts": {
    login: { open: "creates the session" },
    logout: { open: "ends only the sessions of the cookie's own signed, current token, then removes the cookie" },
  },
  "login/page.tsx": { default: { open: "the sign-in form" } },
  "parole/actions.ts": { changePassword: "requirePasswordAccess" },
  "parole/page.tsx": "requirePasswordAccess",
  "priekskatijums/lapa/page.tsx": ADMIN,
};

const ENTRY_FILE = /(^|[/\\])(page\.tsx?|route\.tsx?)$/;
const HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".test.ts"))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

const parse = (file: string, text: string) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

function isUseServerDirective(statement: ts.Statement) {
  return ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression) && statement.expression.text === "use server";
}

/** The guard the function's first statement awaits: `await guard();` or `const user = await guard();`. */
function firstGuard(body: ts.ConciseBody | undefined): string | null {
  if (!body || !ts.isBlock(body)) return null;
  const first = body.statements[0];
  const expression = first && ts.isExpressionStatement(first) ? first.expression
    : first && ts.isVariableStatement(first) ? first.declarationList.declarations[0]?.initializer
    : undefined;
  if (!expression || !ts.isAwaitExpression(expression) || !ts.isCallExpression(expression.expression)) return null;
  return expression.expression.arguments.length === 0 ? expression.expression.expression.getText() : null;
}

/** Names bound by `import { … } from "@/lib/admin-session"`: a local function of the same name does not count. */
function importedGuards(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || (statement.moduleSpecifier as ts.StringLiteral).text !== GUARD_MODULE) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if (!element.propertyName) names.add(element.name.text);
    }
  }
  return names;
}

type Exported = { name: string; body: ts.ConciseBody | undefined };

/** The exported functions of a file, and the export forms this scan cannot follow. */
function exportsOf(source: ts.SourceFile, isActions: boolean): { functions: Exported[]; unsupported: string[] } {
  const functions: Exported[] = [];
  const unsupported: string[] = [];
  const modifiers = (node: ts.Node) => (ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : []);
  const has = (node: ts.Node, kind: ts.SyntaxKind) => modifiers(node).some((modifier) => modifier.kind === kind);

  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && has(statement, ts.SyntaxKind.ExportKeyword)) {
      const name = has(statement, ts.SyntaxKind.DefaultKeyword) ? "default" : statement.name?.text ?? "default";
      functions.push({ name, body: statement.body });
    } else if (ts.isVariableStatement(statement) && has(statement, ts.SyntaxKind.ExportKeyword)) {
      for (const declaration of statement.declarationList.declarations) {
        const name = declaration.name.getText();
        const initializer = declaration.initializer;
        if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
          functions.push({ name, body: initializer.body });
        } else if (isActions || HTTP_METHODS.has(name)) {
          unsupported.push(name);
        } // Otherwise a setting of the page or route, such as `dynamic`.
      }
    } else if (ts.isExportAssignment(statement) || (ts.isExportDeclaration(statement) && !statement.isTypeOnly)) {
      unsupported.push(statement.getText().slice(0, 40));
    }
  }
  return { functions, unsupported };
}

/** What is wrong with one file, given its entry in the table. `file` is relative to src/app/admin/. */
function checkFile(file: string, text: string, rule: Rule): string[] {
  const source = parse(file, text);
  const isActions = source.statements.some(isUseServerDirective);
  const { functions, unsupported } = exportsOf(source, isActions);
  const imported = importedGuards(source);
  const problems = unsupported.map((form) => `${file}: unsupported export form "${form}"`);

  for (const { name, body } of functions) {
    const required = typeof rule === "string" ? rule : rule[name];
    if (required === undefined) {
      problems.push(`${file}: ${name} is not in the table`);
    } else if (typeof required === "string") {
      if (firstGuard(body) !== required || !imported.has(required)) problems.push(`${file}: ${name} must call ${required}() first`);
    }
  }
  if (typeof rule !== "string") {
    for (const name of Object.keys(rule)) {
      if (!functions.some((exported) => exported.name === name)) problems.push(`${file}: the table names ${name}, which is not exported`);
    }
  } else if (functions.length === 0) {
    problems.push(`${file}: no exported function found`);
  }
  return problems;
}

function scan(sourceRoot: string, table: Record<string, Rule>): string[] {
  const adminRoot = path.join(sourceRoot, "app/admin");
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const file of listSourceFiles(sourceRoot)) {
    const text = readFileSync(file, "utf8");
    const mentionsUseServer = /["']use server["']/.test(text);
    const isActions = mentionsUseServer && parse(file, text).statements.some(isUseServerDirective);
    const relative = path.relative(adminRoot, file).split(path.sep).join("/");
    // An inline "use server" inside a component would create actions this scan cannot see.
    if (mentionsUseServer && !isActions) {
      problems.push(`${relative}: "use server" is only allowed as a file-level directive`);
      continue;
    }
    const isAdminEntry = file.startsWith(adminRoot + path.sep) && ENTRY_FILE.test(file);
    if (!isActions && !isAdminEntry) continue;
    const rule = table[relative];
    if (rule === undefined) problems.push(`${relative}: not in the table of required guards`);
    else {
      seen.add(relative);
      problems.push(...checkFile(relative, text, rule));
    }
  }
  for (const file of Object.keys(table)) if (!seen.has(file)) problems.push(`${file}: in the table, but not found`);
  return problems;
}

test("every admin action, page and route handler calls the guard the table requires", () => {
  assert.deepEqual(scan(SOURCE_ROOT, REQUIRED), []);
});

test("every HEAD handler left open refuses with 405", () => {
  const open = Object.entries(REQUIRED).filter(([, need]) => typeof need === "object" && "HEAD" in need).map(([file]) => file);
  assert.equal(open.length, 6);
  for (const file of open) {
    const source = readFileSync(path.join(SOURCE_ROOT, "app/admin", file), "utf8");
    assert.match(source, /export function HEAD\(\) \{\n  return new Response\(null, \{ status: 405/, file);
  }
});

test("the preview and the diagnostics are where the table says", () => {
  assert.equal(REQUIRED["(protected)/diagnostika/page.tsx"], OWNER);
  assert.equal(REQUIRED["priekskatijums/lapa/page.tsx"], ADMIN);
});

describe("planted violations are caught", () => {
  const guarded = (guard: string, declaration: string) =>
    `import { ${guard} } from "${GUARD_MODULE}";\n${declaration} {\n  await ${guard}();\n  return load();\n}\n`;
  const check = (file: string, text: string, rule: Rule) => checkFile(file, text, rule);

  test("a weaker guard than required", () => {
    const page = guarded("requireAdmin", "export default async function Page()");
    assert.deepEqual(check("x/page.tsx", page, ADMIN), []);
    assert.equal(check("x/page.tsx", page, OWNER).length, 1);
    assert.equal(check("x/route.ts", guarded("requireAdmin", "export async function GET()"), { GET: OWNER }).length, 1);
    const action = `"use server";\n${guarded("requirePasswordAccess", "export async function save()")}`;
    assert.equal(check("x/actions.ts", action, ADMIN).length, 1, "the password screen's guard does not open the admin");
  });

  test("the ordinary guard in place of the owner's on the users screen", () => {
    for (const file of ["(protected)/lietotaji/page.tsx", "(protected)/lietotaji/[id]/page.tsx", "(protected)/lietotaji/actions.ts"]) {
      const text = readFileSync(path.join(SOURCE_ROOT, "app/admin", file), "utf8");
      assert.deepEqual(check(file, text, REQUIRED[file]), []);
      assert.ok(check(file, text.replaceAll("requireOwner", "requireAdmin"), REQUIRED[file]).length > 0, file);
    }
  });

  test("no guard, a guard that is not first, not awaited, or not the real one", () => {
    const imports = `import { requireAdmin } from "${GUARD_MODULE}";\n`;
    for (const body of ["  return load();", "  const rows = await load();\n  await requireAdmin();", "  requireAdmin();", "  await requireAdmin().catch(() => {});"]) {
      assert.equal(check("x/page.tsx", `${imports}export default async function Page() {\n${body}\n}\n`, ADMIN).length, 1, body);
    }
    const local = "async function requireAdmin() {}\nexport default async function Page() {\n  await requireAdmin();\n}\n";
    assert.equal(check("x/page.tsx", local, ADMIN).length, 1);
    const kept = guarded("requireOwner", "export default async function Page()").replace("await requireOwner();", "const user = await requireOwner();");
    assert.deepEqual(check("x/page.tsx", kept, OWNER), []);
  });

  test("a second method, generateMetadata, a re-export or a constant handler", () => {
    const route = `${guarded("requireAdmin", "export async function GET()")}export async function POST() {\n  return save();\n}\n`;
    assert.deepEqual(check("x/route.ts", route, ADMIN), ["x/route.ts: POST must call requireAdmin() first"]);
    const page = `${guarded("requireAdmin", "export default async function Page()")}export const dynamic = "force-dynamic";\nexport async function generateMetadata() {\n  return load();\n}\n`;
    assert.deepEqual(check("x/page.tsx", page, ADMIN), ["x/page.tsx: generateMetadata must call requireAdmin() first"]);
    for (const text of [`"use server";\nexport { save } from "./elsewhere";\n`, "export default Page;\n", "export const GET = handler;\n"]) {
      assert.ok(check("x/route.ts", text, ADMIN).length > 0, text);
    }
  });

  test("a file or a function the table does not know", () => {
    const action = `"use server";\n${guarded("requireAdmin", "export async function save()")}`;
    assert.deepEqual(check("x/actions.ts", action, { remove: ADMIN }), [
      "x/actions.ts: save is not in the table",
      "x/actions.ts: the table names remove, which is not exported",
    ]);
    assert.ok(scan(SOURCE_ROOT, {}).includes("(protected)/page.tsx: not in the table of required guards"));
    assert.ok(scan(SOURCE_ROOT, { ...REQUIRED, "gone/page.tsx": ADMIN }).includes("gone/page.tsx: in the table, but not found"));
    assert.ok(scan(SOURCE_ROOT, { ...REQUIRED, "(protected)/page.tsx": OWNER }).some((problem) => problem.startsWith("(protected)/page.tsx")));
  });
});
