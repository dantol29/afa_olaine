import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

// Reads the source for the controls and the size classes each can get, for the tests of the admin's control heights
// (stils/style-guide-sizes.test.ts). Only tests import it, so the TypeScript compiler never reaches the site.

export type ControlKind = "input" | "select" | "file" | "button" | "link";
export type Control = { file: string; line: number; kind: ControlKind; className: string; signature: string };

const SOURCE_ROOT = path.join(process.cwd(), "src");
const MAX_VARIANTS = 256;
// What decides a control's height: vertical padding, fixed sizes, text size, line height and the border's width.
const SIZE_TOKEN = /^(?:(?:p|py|pt|pb|h|min-h|size)-.+|text-(?:xs|sm|base|lg|xl|[2-9]xl|\[[\d.]+(?:px|rem)\])|leading-.+|border(?:-[tby])?(?:-\d)?)$/;
// A link, label or summary is a control only when it is drawn as a box.
const BOXED_TOKEN = /^(?:bg-.+|rounded(?:-.+)?|border(?:-\d)?|h-\d.*|min-h-.+|size-.+|py-.+)$/;

/** The size classes of a class string, sorted; classes for children and pseudo-elements do not size the control. */
export function sizeSignature(className: string) {
  const tokens = className.split(/\s+/).filter((token) => !/\[&|after:|before:|placeholder:|\*/.test(token) && SIZE_TOKEN.test(token.slice(token.lastIndexOf(":") + 1)));
  return [...new Set(tokens)].sort().join(" ");
}

export const normalizeClass = (className: string) => className.split(/\s+/).filter(Boolean).join(" ");

const sourceFiles = () => readdirSync(SOURCE_ROOT, { withFileTypes: true, recursive: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes(".test."))
  .map((entry) => path.relative(SOURCE_ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  .filter((file) => !file.startsWith("app/admin/(protected)/stils/"));

/** Public components that admin screens draw as their own controls: the date field's and the game form's calendars. */
export const PUBLIC_IN_ADMIN = ["components/app-link.tsx", "components/calendar-date-picker.tsx", "components/calendar-month-grid.tsx", "components/ui/select.tsx", "components/week-calendar.tsx"];
export const isAdminFile = (file: string) => /^(app\/admin|components\/admin)\//.test(file) || PUBLIC_IN_ADMIN.includes(file);

/** Every control of the site, once for each class string its expression can produce (each branch of a condition). */
export function scanControls(): Control[] {
  const sources = sourceFiles().map((file) => [file, ts.createSourceFile(file, readFileSync(path.join(SOURCE_ROOT, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)] as const);
  const constants = new Map<string, { file: string; value: ts.Expression }[]>();
  for (const [file, source] of sources) {
    const collect = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
        constants.set(node.name.text, [...(constants.get(node.name.text) ?? []), { file, value: node.initializer }]);
      }
      ts.forEachChild(node, collect);
    };
    collect(source);
  }

  const imports = new Map(sources.map(([file, source]) => [file, new Set(source.statements.filter(ts.isImportDeclaration).flatMap((statement) => {
    const named = statement.importClause?.namedBindings;
    return named && ts.isNamedImports(named) ? named.elements.map((element) => element.name.text) : [];
  }))]));

  const cross = (left: string[], right: string[]) => [...new Set(left.flatMap((a) => right.map((b) => `${a}${b}`)))].slice(0, MAX_VARIANTS);
  const join = (parts: string[][]) => parts.reduce((all, part) => cross(cross(all, [" "]), part), [""]);
  const union = (...parts: string[][]) => [...new Set(parts.flat())].slice(0, MAX_VARIANTS);

  /** The strings an expression can be. What cannot be known from the source (a prop) counts as empty. */
  function variants(node: ts.Node, file: string, depth: number): string[] {
    if (depth > 8) return [""];
    const next = (child: ts.Node, from = file) => variants(child, from, depth + 1);
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isTemplateExpression(node)) {
      return node.templateSpans.reduce((all, span) => cross(cross(all, next(span.expression)), [span.literal.text]), [node.head.text]);
    }
    if (ts.isConditionalExpression(node)) return union(next(node.whenTrue), next(node.whenFalse));
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return union(next(node.right), [""]);
      if (operator === ts.SyntaxKind.PlusToken) return cross(next(node.left), next(node.right));
      return union(next(node.left), next(node.right));
    }
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return next(node.expression);
    if (ts.isJsxExpression(node)) return node.expression ? next(node.expression) : [""];
    if (ts.isArrayLiteralExpression(node)) return join(node.elements.map((element) => next(element)));
    if (ts.isCallExpression(node)) {
      const joined = ts.isPropertyAccessExpression(node.expression) && ts.isArrayLiteralExpression(node.expression.expression);
      return joined ? next((node.expression as ts.PropertyAccessExpression).expression) : join(node.arguments.map((argument) => next(argument)));
    }
    if (ts.isObjectLiteralExpression(node)) {
      return union(...node.properties.map((property) => (ts.isPropertyAssignment(property) ? next(property.initializer) : [""])));
    }
    if (ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) return next(node.expression);
    if (ts.isIdentifier(node)) {
      // A constant of this file, or one it imports; a prop that happens to share its name is not either.
      const found = constants.get(node.text) ?? [];
      const own = found.filter((constant) => constant.file === file);
      const used = own.length > 0 ? own : imports.get(file)?.has(node.text) ? found : [];
      return used.length > 0 ? union(...used.map((constant) => next(constant.value, constant.file))) : [""];
    }
    return [""];
  }

  const controls: Control[] = [];
  for (const [file, source] of sources) {
    const visit = (node: ts.Node) => {
      ts.forEachChild(node, visit);
      if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return;
      const attributes = new Map(node.attributes.properties.filter(ts.isJsxAttribute).map((attribute) => [attribute.name.getText(), attribute.initializer]));
      const text = (name: string) => {
        const value = attributes.get(name);
        return value && ts.isStringLiteral(value) ? value.text : "";
      };
      const tag = node.tagName.getText();
      const type = text("type");
      const value = attributes.get("className");
      const strings = value ? variants(value, file, 0).map(normalizeClass) : [""];
      let kind: ControlKind;
      if (tag === "select") kind = "select";
      else if (tag === "input") {
        if (["hidden", "checkbox", "radio"].includes(type) || attributes.has("hidden")) return;
        kind = type === "file" ? "file" : "input";
      } else if (tag === "button" || text("role") === "button" || /Trigger$/.test(tag)) kind = "button";
      else if (["a", "Link", "AppLink", "TextLink", "SiteNavLink", "label", "summary"].includes(tag)) kind = "link";
      else if (strings.some((string) => string.split(" ").includes("admin-field"))) kind = "button";
      else return;
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      for (const className of new Set(strings)) {
        if (kind === "link" && !className.split(" ").some((token) => BOXED_TOKEN.test(token))) continue;
        controls.push({ file, line, kind, className, signature: sizeSignature(className) });
      }
    };
    visit(source);
  }
  return controls;
}
