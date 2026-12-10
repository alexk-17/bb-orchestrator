import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

type Pattern = { name: string; re: RegExp; secret?: boolean };
type Hit = { file: string; line: number; rule: string; match: string };
type ScanReport = { files: number; hits: Hit[]; binaries: string[]; symlinks: string[]; pinned: string[] };
type SelectedFile = { from: string; to: string };

type ScanModule = {
  BUILTIN_PATTERNS: Pattern[];
  loadTerms(text: string): Pattern[];
  loadAllow(text: string): string[];
  loadPins(text: string): Map<string, string>;
  scanFiles(root: string, files: Array<string | SelectedFile>, patterns: Pattern[], allow: string[], pins?: Map<string, string>): ScanReport;
};

type ExportModule = {
  workingTreeFiles(repoRoot?: string): SelectedFile[];
};

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RELEASE = join(REPO, "release");
const HAS_RELEASE = existsSync(RELEASE);

async function loadScanner() {
  const scan = (await import(pathToFileURL(join(RELEASE, "scan.mjs")).href)) as ScanModule;
  const exp = (await import(pathToFileURL(join(RELEASE, "export.mjs")).href)) as ExportModule;
  const termsText = readFileSync(join(RELEASE, "private-terms.txt"), "utf8");
  const patterns = [...scan.BUILTIN_PATTERNS, ...scan.loadTerms(termsText)];
  const allow = scan.loadAllow(readFileSync(join(RELEASE, "scan-allow.txt"), "utf8"));
  const pins = scan.loadPins(readFileSync(join(RELEASE, "image-pins.txt"), "utf8"));
  return { scan, exp, termsText, patterns, allow, pins };
}

function formatFailures(report: ScanReport): string[] {
  return [
    ...report.hits.map((h) => `${h.file}:${h.line === 0 ? "path" : h.line}  ${h.rule}  ${JSON.stringify(h.match)}`),
    ...report.binaries.map((b) => `${b}: unpinned binary`),
    ...report.symlinks.map((s) => `${s}: symlink not allowed`),
  ];
}

function firstPlainWordTerm(termsText: string): string {
  for (const raw of termsText.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#") || line.startsWith("re:")) continue;
    if (/^[A-Za-z]{3,}$/.test(line)) return line;
  }
  throw new Error("no plain alphabetic term found in release/private-terms.txt");
}

test("exportable working-tree files pass the release privacy scan", async (t) => {
  if (!HAS_RELEASE) {
    t.skip("private release directory is not present in the public export");
    return;
  }
  const { scan, exp, patterns, allow, pins } = await loadScanner();
  const files = exp.workingTreeFiles(REPO);
  assert.ok(files.length > 0, "expected exportable files");
  const report = scan.scanFiles(REPO, files, patterns, allow, pins);
  const failures = formatFailures(report);
  assert.equal(failures.length, 0, `privacy scan failed:\n${failures.join("\n")}`);
});

test("planted fixtures in TMPDIR catch a private term and a term-containing identifier", async (t) => {
  if (!HAS_RELEASE) {
    t.skip("private release directory is not present in the public export");
    return;
  }
  const { scan, patterns, allow, pins, termsText } = await loadScanner();
  const term = firstPlainWordTerm(termsText);
  const mid = Math.max(1, Math.floor(term.length / 2));
  const embedded = `opt${term.slice(0, mid).toLowerCase()}${term.slice(mid, mid + 1).toUpperCase()}${term.slice(mid + 1).toLowerCase()}flag`;
  assert.match(embedded, /^[A-Za-z_][A-Za-z0-9_]*$/);
  assert.ok(embedded.length > term.length);

  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "privacy-scan-"));
  try {
    writeFileSync(join(dir, "direct.ts"), `const note = "ask ${term} first";\n`);
    writeFileSync(join(dir, "ident.ts"), `export const ${embedded} = true;\n`);

    const direct = scan.scanFiles(dir, ["direct.ts"], patterns, allow, pins);
    assert.equal(direct.hits.length, 1);
    assert.equal(direct.hits[0].file, "direct.ts");
    assert.equal(direct.hits[0].line, 1);
    assert.equal(direct.hits[0].match.toLowerCase(), term.toLowerCase());
    assert.match(formatFailures(direct)[0], /^direct\.ts:1\s+/);

    const ident = scan.scanFiles(dir, ["ident.ts"], patterns, allow, pins);
    assert.equal(ident.hits.length, 1);
    assert.equal(ident.hits[0].file, "ident.ts");
    assert.equal(ident.hits[0].line, 1);
    assert.equal(ident.hits[0].match.toLowerCase(), term.toLowerCase());
    assert.match(formatFailures(ident)[0], /^ident\.ts:1\s+/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
