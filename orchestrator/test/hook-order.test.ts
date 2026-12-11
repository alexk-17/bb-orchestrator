// A hook after an early return crashes the panel (React error 310) once data arrives after a loading render.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import ts from "typescript";

const ROOT = new URL("..", import.meta.url).pathname;

function sources(): string[] {
  const out: string[] = [join(ROOT, "app.tsx")];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      if (e.startsWith(".") || e === "node_modules" || e === "test") continue;
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e)) out.push(p);
    }
  };
  for (const d of ["app", "cloud", "gameboy", "multiplayer"]) walk(join(ROOT, d));
  return out;
}

const isFn = (n: ts.Node) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);
const isHook = (n: ts.Node): n is ts.CallExpression =>
  ts.isCallExpression(n) &&
  ((ts.isIdentifier(n.expression) && /^use[A-Z]/.test(n.expression.text)) || (ts.isPropertyAccessExpression(n.expression) && /^use[A-Z]/.test(n.expression.name.text)));

function hooksIn(n: ts.Node, out: ts.CallExpression[]) {
  if (isFn(n)) return;
  if (isHook(n)) out.push(n);
  ts.forEachChild(n, (c) => hooksIn(c, out));
}

function returns(n: ts.Node): boolean {
  if (isFn(n)) return false;
  if (ts.isReturnStatement(n)) return true;
  return !!ts.forEachChild(n, (c) => returns(c) || undefined);
}

/** True when the hook runs only on some paths through its statement: a branch, a loop, or the right side of && || ??. */
function conditional(h: ts.Node, stop: ts.Node): boolean {
  let child: ts.Node = h;
  for (let p = h.parent; p && p !== stop; child = p, p = p.parent) {
    if (ts.isIfStatement(p) && child !== p.expression) return true;
    if ("whenTrue" in p && child !== (p as unknown as { condition: ts.Node }).condition) return true;
    if (ts.isIterationStatement(p, false)) return true;
    if (ts.isBinaryExpression(p) && child === p.right && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind)) return true;
  }
  return false;
}

export function hookOrderProblems(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const check = (fn: ts.FunctionLikeDeclaration) => {
    const name = fn.name ? fn.name.getText(sf) : ts.isVariableDeclaration(fn.parent) ? fn.parent.name.getText(sf) : "";
    if (!/^([A-Z]|use[A-Z])/.test(name) || !fn.body || !ts.isBlock(fn.body)) return;
    let returned = false;
    for (const st of fn.body.statements) {
      const hooks: ts.CallExpression[] = [];
      hooksIn(st, hooks);
      for (const h of hooks) {
        const why = returned ? "after an early return" : conditional(h, st.parent) ? "conditionally" : null;
        if (why) found.push(`${relative(ROOT, file)}:${sf.getLineAndCharacterOfPosition(h.getStart(sf)).line + 1} ${name} calls ${h.expression.getText(sf)} ${why}`);
      }
      if (!ts.isReturnStatement(st) && returns(st)) returned = true;
    }
  };
  const visit = (n: ts.Node) => {
    if (isFn(n)) check(n as ts.FunctionLikeDeclaration);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

test("every component calls its hooks unconditionally, before any early return", () => {
  const found = sources().flatMap((f) => hookOrderProblems(f, readFileSync(f, "utf8")));
  assert.deepEqual(found, [], "move each hook above the component's first return and out of branches");
});

test("the check catches a hook after a loading return, and allows a hook used as the condition", () => {
  const bad = `export function Box({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  const ref = useRef(null);
  return null;
}`;
  assert.equal(hookOrderProblems(join(ROOT, "app/x.tsx"), bad).length, 1);
  const branch = `export function Box({ on }: { on: boolean }) {
  if (on) useEffect(() => {});
  return null;
}`;
  assert.equal(hookOrderProblems(join(ROOT, "app/x.tsx"), branch).length, 1);
  const ok = `export function Box() {
  const shown = usePaneShown();
  if (useContext(Flat)) return null;
  return shown ? null : null;
}`;
  assert.deepEqual(hookOrderProblems(join(ROOT, "app/x.tsx"), ok), []);
});
