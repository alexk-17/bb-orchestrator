// Built dist/ must start CoS, Steward and leads without a briefs/ folder beside server.js.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BRIEF_VARS, BRIEFS, loadBrief, pokemonSentence } from "../core/start.ts";

const root = join(import.meta.dirname, "..");

test("briefs.generated.ts matches briefs/*.md", () => {
  execFileSync(process.execPath, [join(root, "scripts", "gen-briefs.mjs"), "--check"], { stdio: "pipe" });
});

test("bb plugin build bundles briefs: loadBrief works with no dist/briefs and no briefDir", () => {
  execFileSync("npm", ["run", "build"], { cwd: root, stdio: "pipe" });
  const dist = join(root, "dist");
  assert.ok(existsSync(join(dist, "server.js")));
  assert.equal(existsSync(join(dist, "briefs")), false);
  const server = readFileSync(join(dist, "server.js"), "utf8");
  assert.match(server, /PROJECT\.md win/, "lead brief text is in the server bundle");

  const vars = {
    slug: "demo",
    address: "lead:demo",
    pokemon: pokemonSentence("Garchomp"),
    folder: "/srv/projects/demo",
    repo: "/srv/repos/app",
    base: "dev",
    owner: "the owner",
  };
  for (const name of BRIEFS) {
    const given = Object.fromEntries(BRIEF_VARS[name].map((k) => [k, vars[k as keyof typeof vars] ?? "x"]));
    const text = loadBrief(name, given);
    assert.doesNotMatch(text, /\{[a-z][a-z0-9_]*\}/, `${name}: no placeholder left`);
    assert.ok(text.length > 200, `${name}: non-trivial brief`);
  }
});