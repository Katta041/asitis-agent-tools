// What Copilot CLI 1.0.129 did in the lab runs of 31 December 2026 (headless, macOS, scripted model), one
// test per difference from asitis 0.5.1. The numbers in the names are the causes in the lab report.
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { analyse } from "../src/doc.js";
import { Budget } from "../src/load/glob.js";
import { compileCopilot, copilotFields, copilotHit, copilotScope } from "../src/load/copilot-fields.js";
import { connect, tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

type Files = Record<string, string | { link: string }>;
function temp(files: Files, git = true): string {
  const t = tempDir("asitis-copilot-");
  temps.push(t.cleanup);
  if (git) mkdirSync(path.join(t.dir, ".git"));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    if (typeof body === "string") writeFileSync(path.join(t.dir, rel), body);
    else symlinkSync(body.link, path.join(t.dir, rel));
  }
  return t.dir;
}
async function cli(args: string[], cwd: string): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const io: CliIO = { out: (s) => void (out += s), err: (s) => void (err += s), cwd, nodeVersion: process.versions.node, debug: false };
  const code = await run(args, io);
  return { code, out, err };
}

interface Step { path: string; kind: string; trigger: string; when: string; counted: boolean; tokens: number; basis: string; source: string; scope: string; note?: string; patterns?: string[]; matches?: number | null; surface?: string; otherSurfaces?: Array<{ surfaces: string[]; answer: string; detail: string; basis: string; source: string; matches?: number | null }> }
interface Plan { steps: Step[]; skipped: Array<{ path: string; reason: string; basis: string }>; notes: string[]; totals: { launchTokens: number; launchSteps: number }; warnings: string[] }

async function loads(files: Files, opts: { cwd?: string; git?: boolean } = {}): Promise<Plan & { at: (p: string) => Step | undefined; no: (p: string) => string | undefined; launch: string[]; root: string }> {
  const root = temp(files, opts.git ?? true);
  const r = await cli(["loads", opts.cwd ?? ".", "--tool", "copilot", "--format", "json"], root);
  expect(r.err).toBe("");
  const p = JSON.parse(r.out).tools[0] as Plan;
  return {
    ...p,
    root,
    at: (x) => p.steps.find((s) => s.path === x),
    no: (x) => p.skipped.find((s) => s.path === x)?.reason,
    launch: p.steps.filter((s) => s.trigger === "launch" && s.counted && s.kind !== "listing").map((s) => s.path),
  };
}
const fm = (head: string, body = "Body text here.\n"): string => `---\n${head}\n---\n${body}`;
const I = ".github/instructions";
const R = ".claude/rules";

describe("1. a .github/instructions file with no applyTo is sent at launch", () => {
  test("plain, description only, empty, null and [] all load at launch and count", async () => {
    const p = await loads({
      [`${I}/a.instructions.md`]: "hello there\n",
      [`${I}/d.instructions.md`]: fm("description: hi"),
      [`${I}/e.instructions.md`]: fm('applyTo: ""'),
      [`${I}/n.instructions.md`]: fm("applyTo: null"),
      [`${I}/l.instructions.md`]: fm("applyTo: []"),
      [`${I}/deep/b.instructions.md`]: "deep\n",
      [`${I}/g.instructions.md`]: fm('globs: "**/*.ts"'),
    });
    for (const n of ["a", "d", "e", "n", "l", "deep/b", "g"]) {
      const s = p.at(`${I}/${n}.instructions.md`)!;
      expect([n, s.trigger, s.counted, s.basis]).toEqual([n, "launch", true, "canary"]);
      expect(s.source).toContain("copilot CLI 1.0.129");
      expect(s.tokens).toBeGreaterThan(0);
    }
    expect(p.totals.launchSteps).toBe(7);
    expect(JSON.stringify(p)).not.toContain("can't tell when it loads");
  });
  test("the step says what VS Code's docs say, since nobody ran VS Code", async () => {
    const p = await loads({ [`${I}/a.instructions.md`]: "hello\n", [`${I}/d.instructions.md`]: fm("description: hi") });
    const e = p.at(`${I}/a.instructions.md`)!.otherSurfaces![0]!;
    expect(e.surfaces).toEqual(["vscode", "cloud-agent"]);
    expect(e.answer).toBe("unknown");
    expect(e.basis).toBe("documented");
    expect(e.detail).toMatch(/no default pattern/);
    expect(p.at(`${I}/d.instructions.md`)!.otherSurfaces![0]!.detail).toMatch(/description/);
  });
  test("a .claude/rules file with no paths has no second answer", async () => {
    const p = await loads({ [`${R}/a.md`]: "rule\n" });
    expect(p.at(`${R}/a.md`)).toMatchObject({ trigger: "launch", counted: true, basis: "canary" });
    expect(p.at(`${R}/a.md`)!.otherSurfaces?.[0]).toBeUndefined();
  });
});

describe("2. applyTo ** is sent at launch", () => {
  test("**, **/* and * in either folder and with either key", async () => {
    const p = await loads({
      [`${I}/a.instructions.md`]: fm('applyTo: "**"'),
      [`${I}/b.instructions.md`]: fm('applyTo: "**/*"'),
      [`${I}/c.instructions.md`]: fm('applyTo: "*"'),
      [`${R}/a.md`]: fm('paths: "**"'),
      [`${R}/c.md`]: fm('paths: "*"'),
      "src/x.ts": "",
    });
    expect(p.launch.sort()).toEqual([`${R}/a.md`, `${R}/c.md`, `${I}/a.instructions.md`, `${I}/b.instructions.md`, `${I}/c.instructions.md`]);
    expect(p.at(`${I}/a.instructions.md`)!.otherSurfaces?.[0]).toBeUndefined();
    expect(p.steps.some((s) => s.kind === "listing")).toBe(false);
  });
  test("'**, **/*.py' and '**/**' stay on match, and match every file", async () => {
    const p = await loads({ [`${I}/a.instructions.md`]: fm('applyTo: "**, **/*.py"'), [`${I}/b.instructions.md`]: fm('applyTo: "**/**"'), "src/x.ts": "", "y.md": "" });
    for (const n of ["a", "b"]) expect(p.at(`${I}/${n}.instructions.md`)).toMatchObject({ trigger: "on-match", counted: false });
    expect(p.at(`${I}/b.instructions.md`)!.matches).toBeGreaterThanOrEqual(4);
  });
});

describe("3. frontmatter is read line by line", () => {
  test("unquoted applyTo: **/*.ts scopes the file, with the YAML broken or not", async () => {
    const p = await loads({
      [`${I}/u.instructions.md`]: "---\napplyTo: **/*.ts\n---\nbody\n",
      [`${I}/k.instructions.md`]: '---\napplyTo: "**/*.ts"\nfoo: [unclosed\n---\nbody\n',
      [`${R}/k.md`]: '---\npaths: "**/*.ts"\nfoo: [unclosed\n---\nbody\n',
      [`${I}/dup.instructions.md`]: '---\napplyTo: "**/*.py"\napplyTo: "**/*.ts"\n---\nbody\n',
      "src/a.ts": "",
    });
    for (const f of [`${I}/u.instructions.md`, `${I}/k.instructions.md`, `${R}/k.md`]) expect(p.at(f)).toMatchObject({ trigger: "on-match", patterns: ["**/*.ts"], matches: 1, basis: "canary" });
    expect(p.at(`${I}/dup.instructions.md`)).toMatchObject({ trigger: "on-match", patterns: ["**/*.py"], matches: 0 });
    // Whether VS Code reads YAML that doesn't parse isn't documented or tested.
    expect(p.at(`${I}/u.instructions.md`)!.otherSurfaces?.[0]).toMatchObject({ answer: "unknown", basis: "assumed" });
  });
  test("a lost key means the whole file at launch: indented, never closed, blank line first", async () => {
    const p = await loads({
      [`${I}/ind.instructions.md`]: '---\nfoo: : :\n  - x\n applyTo: "**/*.ts"\n---\nbody\n',
      [`${R}/ind.md`]: '---\nfoo: : :\n  - x\n paths: "**/*.ts"\n---\nbody\n',
      [`${I}/open.instructions.md`]: '---\napplyTo: "**/*.ts"\nbody\n',
      [`${R}/open.md`]: '---\npaths: "**/*.ts"\nbody\n',
      [`${I}/blank.instructions.md`]: '\n---\napplyTo: "**/*.ts"\n---\nbody\n',
      [`${R}/blank.md`]: '\n---\npaths: "**/*.ts"\n---\nbody\n',
      "src/a.ts": "",
    });
    for (const s of p.steps.filter((x) => x.kind === "file")) expect([s.path, s.trigger, s.counted]).toEqual([s.path, "launch", true]);
    expect(p.steps.filter((x) => x.kind === "file")).toHaveLength(6);
  });
  test("CRLF and a BOM are fine", async () => {
    const p = await loads({ [`${I}/c.instructions.md`]: '---\r\napplyTo: "**/*.ts"\r\n---\r\nbody\r\n', [`${R}/b.md`]: '﻿---\npaths: "**/*.ts"\n---\nbody', "a.ts": "" });
    expect(p.at(`${I}/c.instructions.md`)).toMatchObject({ trigger: "on-match", matches: 1 });
    expect(p.at(`${R}/b.md`)).toMatchObject({ trigger: "on-match", matches: 1 });
  });
});

describe("4. only viewing a file loads the later ones", () => {
  test("the wording says view, and the plan says what doesn't count", async () => {
    const p = await loads({ [`${I}/a.instructions.md`]: fm('applyTo: "**/*.ts"'), "sub/AGENTS.md": "sub\n", "sub/x.ts": "" });
    expect(p.at(`${I}/a.instructions.md`)!.when).toBe("when the agent views a file matching **/*.ts");
    expect(p.at("sub/AGENTS.md")!.when).toBe("when the agent views a file in sub");
    expect(p.notes.join(" ")).toMatch(/edit|shell/);
    expect(JSON.stringify(p.steps)).not.toContain("works with");
  });
});

describe("5. a pattern with no slash matches at any depth", () => {
  test("*.ts and a bare name count files in subfolders, and the docs' reading is beside it", async () => {
    const p = await loads({ [`${I}/a.instructions.md`]: fm('applyTo: "*.ts"'), [`${I}/n.instructions.md`]: fm('applyTo: "b.ts"'), "x.ts": "", "src/a.ts": "", "src/deep/b.ts": "" });
    const a = p.at(`${I}/a.instructions.md`)!;
    expect(a.matches).toBe(3);
    expect(a.otherSurfaces?.[0]).toMatchObject({ surfaces: ["vscode", "cloud-agent"], answer: "later", matches: 1, basis: "documented" });
    const n = p.at(`${I}/n.instructions.md`)!;
    expect(n.matches).toBe(1);
    expect(n.otherSurfaces?.[0]).toMatchObject({ answer: "not-now", matches: 0 });
  });
  test("no second answer when both readings find the same files", async () => {
    const p = await loads({ [`${I}/a.instructions.md`]: fm('applyTo: "*.ts"'), "x.ts": "", "src/a.py": "" });
    expect(p.at(`${I}/a.instructions.md`)!.matches).toBe(1);
    expect(p.at(`${I}/a.instructions.md`)!.otherSurfaces?.[0]).toBeUndefined();
  });
});

describe("6. sibling folders load on view when the session starts in a subfolder", () => {
  test("other/ is on-read, not skipped", async () => {
    const p = await loads({ "sub/AGENTS.md": "s\n", "other/AGENTS.md": "o\n", "other/CLAUDE.md": "oc\n", "other/.claude/rules/a.md": "r\n", "other/.github/instructions/i.instructions.md": "i\n", "other/z.ts": "" }, { cwd: "sub" });
    for (const f of ["other/AGENTS.md", "other/CLAUDE.md", "other/.claude/rules/a.md", "other/.github/instructions/i.instructions.md"]) expect(p.at(f)).toMatchObject({ trigger: "on-read", scope: "other", basis: "canary" });
    expect(p.skipped).toEqual([]);
  });
});

describe("7. a nested .claude/CLAUDE.md loads on view", () => {
  test("pkg/web/.claude/CLAUDE.md is for pkg/web", async () => {
    const p = await loads({ "pkg/web/.claude/CLAUDE.md": "c\n", "pkg/web/util.py": "" });
    expect(p.at("pkg/web/.claude/CLAUDE.md")).toMatchObject({ trigger: "on-read", scope: "pkg/web" });
  });
});

describe("8. with no Git repository only the start folder is read", () => {
  test("started in sub: nothing from the folders above", async () => {
    const p = await loads({ "AGENTS.md": "root\n", ".claude/rules/a.md": "r\n", ".github/copilot-instructions.md": "c\n", [`${I}/t.instructions.md`]: fm('applyTo: "**/*.ts"'), "sub/AGENTS.md": "s\n", "sub/x.ts": "", "sub/deep/AGENTS.md": "d\n" }, { cwd: "sub", git: false });
    expect(p.launch).toEqual(["sub/AGENTS.md"]);
    expect(p.at("sub/deep/AGENTS.md")).toMatchObject({ trigger: "on-read" });
    for (const f of ["AGENTS.md", ".claude/rules/a.md", ".github/copilot-instructions.md", `${I}/t.instructions.md`]) expect(p.no(f)).toMatch(/no Git repository/);
    expect(p.notes.join(" ")).not.toMatch(/assumes the project folder is the repository root/);
  });
  test("started at the project folder: its own files load as before", async () => {
    const p = await loads({ "AGENTS.md": "root\n", ".claude/rules/a.md": "r\n", "sub/AGENTS.md": "s\n" }, { git: false });
    expect(p.launch).toEqual(["AGENTS.md", ".claude/rules/a.md"]);
    expect(p.at("sub/AGENTS.md")).toMatchObject({ trigger: "on-read" });
  });
});

describe("9. scoped files cost a table row at launch", () => {
  test("one listing step with a row per scoped file of the root and the start folder", async () => {
    const p = await loads({ [`${I}/a.instructions.md`]: fm('applyTo: "**/*.ts"\ndescription: "TypeScript style"'), [`${R}/b.md`]: fm('paths: "src/**"'), [`sub/${I}/n.instructions.md`]: fm('applyTo: "**/*.py"'), "AGENTS.md": "x\n" });
    const rows = p.steps.filter((s) => s.kind === "listing");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ trigger: "launch", counted: true, basis: "canary" });
    expect(rows[0]!.path).toMatch(/2 files/);
    // | **/*.ts | '.github/instructions/a.instructions.md' | TypeScript style | is 70 characters by itself.
    expect(rows[0]!.tokens).toBeGreaterThan(40);
    expect(rows[0]!.tokens).toBeLessThan(120);
    expect(p.at(`${I}/a.instructions.md`)).toMatchObject({ trigger: "on-match", counted: false });
  });
  test("no table when nothing is scoped", async () => {
    const p = await loads({ "AGENTS.md": "x\n", [`${R}/b.md`]: "always\n" });
    expect(p.steps.some((s) => s.kind === "listing")).toBe(false);
  });
});

describe("10. rules of a folder between the Git root and the start folder never load", () => {
  test("sub's rules and instructions are skipped when started in sub/deep; its named files load", async () => {
    const p = await loads({ "sub/.claude/rules/r.md": "r\n", [`sub/${I}/i.instructions.md`]: "i\n", [`sub/${I}/t.instructions.md`]: fm('applyTo: "**/*.ts"'), "sub/AGENTS.md": "s\n", "sub/x.ts": "", "sub/deep/y.ts": "" }, { cwd: "sub/deep" });
    expect(p.launch).toEqual(["sub/AGENTS.md"]);
    for (const f of ["sub/.claude/rules/r.md", `sub/${I}/i.instructions.md`, `sub/${I}/t.instructions.md`]) expect(p.no(f)).toMatch(/between/);
  });
});

describe("11. patterns in a nested folder count from the Git root", () => {
  test("deep/*.ts in sub matches nothing, sub/deep/*.ts does, and only files in sub count", async () => {
    const p = await loads({
      [`sub/${I}/rel.instructions.md`]: fm('applyTo: "deep/*.ts"'),
      [`sub/${I}/root.instructions.md`]: fm('applyTo: "sub/deep/*.ts"'),
      [`sub/${R}/any.md`]: fm('paths: "**/*.ts"'),
      "sub/deep/y.ts": "",
      "deep/z.ts": "",
      "other/w.ts": "",
    });
    expect(p.at(`sub/${I}/rel.instructions.md`)).toMatchObject({ trigger: "on-match", matches: 0, scope: "sub" });
    expect(p.at(`sub/${I}/root.instructions.md`)).toMatchObject({ trigger: "on-match", matches: 1 });
    expect(p.at(`sub/${R}/any.md`)).toMatchObject({ trigger: "on-match", matches: 1 });
    expect(p.at(`sub/${R}/any.md`)!.when).toBe("when the agent views a file in sub matching **/*.ts");
    expect(p.steps.some((s) => s.kind === "listing")).toBe(false);
  });
  test("started in sub, root patterns still count from the root", async () => {
    const p = await loads({ [`${I}/rel.instructions.md`]: fm('applyTo: "deep/*.ts"'), [`${I}/root.instructions.md`]: fm('applyTo: "sub/deep/*.ts"'), "sub/deep/y.ts": "" }, { cwd: "sub" });
    expect(p.at(`${I}/rel.instructions.md`)!.matches).toBe(0);
    expect(p.at(`${I}/root.instructions.md`)!.matches).toBe(1);
  });
});

describe("12. copies are the same only byte for byte, after imports", () => {
  const counted = (p: Plan): string[] => p.steps.filter((s) => s.trigger === "launch" && s.counted && s.kind === "file").map((s) => s.path);
  test("a trailing newline or CRLF makes two files", async () => {
    expect(counted(await loads({ "AGENTS.md": "same\n", "CLAUDE.md": "same" }))).toEqual(["AGENTS.md", "CLAUDE.md"]);
    expect(counted(await loads({ "AGENTS.md": "a\nb", "CLAUDE.md": "a\r\nb" }))).toEqual(["AGENTS.md", "CLAUDE.md"]);
  });
  test("identical bytes count once, and a BOM doesn't matter", async () => {
    expect(counted(await loads({ "AGENTS.md": "same", "CLAUDE.md": "same", "GEMINI.md": "same" }))).toEqual(["AGENTS.md"]);
    expect(counted(await loads({ "AGENTS.md": "﻿same", "CLAUDE.md": "same" }))).toEqual(["AGENTS.md"]);
  });
  test("AGENTS.md and GEMINI.md with the same @import are both sent: it expands in one only", async () => {
    expect(counted(await loads({ "AGENTS.md": "same\n@x.md\n", "GEMINI.md": "same\n@x.md\n", "x.md": "imported" }))).toEqual(["AGENTS.md", "GEMINI.md"]);
    expect(counted(await loads({ "AGENTS.md": "same\n@x.md\n", "CLAUDE.md": "same\n@x.md\n", "x.md": "imported" }))).toEqual(["AGENTS.md"]);
  });
});

describe("13. excludeAgent", () => {
  test("cloud-agent and coding-agent drop the file in both folders; code-review, cli and copilot-cli keep it", async () => {
    const files: Files = { "a.ts": "" };
    for (const [n, v] of [["cloud", '"cloud-agent"'], ["coding", '"coding-agent"'], ["list", '["code-review", "cloud-agent"]'], ["review", '"code-review"'], ["cli", '"copilot-cli"']] as const) {
      files[`${I}/${n}.instructions.md`] = fm(`applyTo: "**/*.ts"\nexcludeAgent: ${v}`);
      files[`${R}/${n}.md`] = fm(`paths: "**/*.ts"\nexcludeAgent: ${v}`);
    }
    const p = await loads(files);
    for (const n of ["cloud", "coding", "list"]) {
      expect(p.no(`${I}/${n}.instructions.md`)).toMatch(/excludeAgent/);
      expect(p.no(`${R}/${n}.md`)).toMatch(/excludeAgent/);
    }
    for (const n of ["review", "cli"]) {
      expect(p.at(`${I}/${n}.instructions.md`)).toMatchObject({ trigger: "on-match" });
      expect(p.at(`${R}/${n}.md`)).toMatchObject({ trigger: "on-match" });
    }
  });
});

describe("14. applyTo wins over paths, and paths works in .instructions.md", () => {
  test("both keys, both folders", async () => {
    const p = await loads({ [`${I}/b.instructions.md`]: fm('applyTo: "**/*.py"\npaths: "**/*.ts"'), [`${R}/b.md`]: fm('applyTo: "**/*.py"\npaths: "**/*.ts"'), [`${I}/p.instructions.md`]: fm('paths: "**/*.ts"'), [`${R}/a.md`]: fm('applyTo: "**/*.ts"'), "src/a.ts": "" });
    expect(p.at(`${I}/b.instructions.md`)).toMatchObject({ patterns: ["**/*.py"], matches: 0 });
    expect(p.at(`${R}/b.md`)).toMatchObject({ patterns: ["**/*.py"], matches: 0 });
    expect(p.at(`${I}/p.instructions.md`)).toMatchObject({ trigger: "on-match", patterns: ["**/*.ts"], matches: 1 });
    expect(p.at(`${R}/a.md`)).toMatchObject({ trigger: "on-match", patterns: ["**/*.ts"], matches: 1 });
  });
});

describe("15. import limits", () => {
  test("a chain is followed 8 files deep", async () => {
    const files: Files = { "AGENTS.md": "top\n@c1.md\n" };
    for (let i = 1; i <= 10; i++) files[`c${i}.md`] = `level ${i}\n${i < 10 ? `@c${i + 1}.md\n` : ""}`;
    const p = await loads(files);
    expect(p.steps.filter((s) => s.kind === "import" && s.counted).map((s) => s.path)).toEqual(["c1.md", "c2.md", "c3.md", "c4.md", "c5.md", "c6.md", "c7.md", "c8.md"]);
  });
  test("at most 64 imported files for one instruction file, and the rest are named as left out", async () => {
    const files: Files = { "AGENTS.md": Array.from({ length: 70 }, (_, i) => `@c${i}.md`).join("\n") };
    for (let i = 0; i < 70; i++) files[`c${i}.md`] = `file ${i}\n`;
    const p = await loads(files);
    // The JSON lists 60 steps a page, so go by the totals: AGENTS.md and 64 imports.
    expect(p.totals.launchSteps).toBe(65);
    const text = (await cli(["loads", ".", "--tool", "copilot"], p.root)).out;
    expect(text.match(/past the 64 imported files Copilot CLI reads for one instruction file/g)).toHaveLength(6);
  });
  test("imports stop at 524,288 bytes for one instruction file", async () => {
    const p = await loads({ "AGENTS.md": "top\n@small.md\n@big.md\n@after.md\n", "small.md": "s\n", "big.md": "x".repeat(530_000), "after.md": "a\n" });
    expect(p.steps.filter((s) => s.kind === "import" && s.counted).map((s) => s.path)).toEqual(["small.md", "after.md"]);
    expect(p.steps.find((s) => s.path === "big.md")).toMatchObject({ kind: "missing", tokens: 0 });
    expect(p.totals.launchSteps).toBe(3);
    expect(p.steps.find((s) => s.path === "big.md")!.note).toMatch(/524,288 bytes/);
  });
});

// The 50 patterns by 9 files the lab ran through the real CLI (e1-instr.txt). Y: loaded after viewing that file.
const TARGETS = ["x.ts", "src/a.ts", "src/deep/b.ts", "src/a.py", "docs/R.md", ".hidden/c.ts", "src/.env", "src/my file.ts", "src/U.TS"];
const MATRIX: Array<[string, string]> = [
  ["*.ts", "YYY..Y.Y."], ["**/*.ts", "YYY..Y.Y."], ["src/*.ts", ".Y.....Y."], ["src/**", ".YYY..YYY"], ["src/**/*.ts", ".YY....Y."], ["**/src/**", ".YYY..YYY"],
  ["src", "........."], ["src/", "........."], ["./src/*.ts", ".Y.....Y."], ["/src/*.ts", "........."], ["*.{ts,py}", "YYYY.Y.Y."], ["**/*.{ts,py}", "YYYY.Y.Y."],
  ["*.ts,*.py", "YYYY.Y.Y."], ["**/*.ts, **/*.py", "YYYY.Y.Y."], ["**/**", "YYYYYYYYY"], ["!**/*.ts", "...YY.Y.Y"], ["a.ts", ".Y......."], ["src/a.ts", ".Y......."],
  ["**/a.ts", ".Y......."], ["*.TS", "........Y"], ["[ab].ts", ".YY......"], ["src/?.ts", ".Y......."], ["**/.env", "......Y.."], [".hidden/**", ".....Y..."],
  ["  **/*.ts  ", "YYY..Y.Y."], ["**/*.md", "....Y...."], ["docs/**,src/deep/**", "..Y.Y...."], ["**/*.ts,", "YYY..Y.Y."], ["x.ts", "Y........"], ["**,**/*.py", "YYYYYYYYY"],
  ["*.ts **/*.py", "........."], ["**/my file.ts", ".......Y."], ["src/**/", "........."], ["**/deep/*", "..Y......"], ["{src,docs}/**", ".YYYY.YYY"], ["**\\*.ts", "........."],
  ["**/", "YYYYYYYYY"], ["***", "YYYYYYYYY"], ["**/*.t[s", "........."],
];

describe("16 and 17. patterns as the CLI matched them", () => {
  test("every row of the lab's pattern table", () => {
    for (const [pattern, want] of MATRIX) {
      const doc = analyse({ rel: `${I}/p.instructions.md`, abs: "/x", real: "/x", buf: Buffer.from(`---\napplyTo: ${JSON.stringify(pattern)}\n---\nbody\n`), root: { real: "/", extra: false } } as never, "p");
      const s = copilotScope(doc);
      expect([pattern, s.always]).toEqual([pattern, false]);
      const globs = s.patterns.map((x) => compileCopilot(x));
      expect([pattern, globs.includes(null)]).toEqual([pattern, false]);
      const got = TARGETS.map((t) => (copilotHit(globs as never, t, new Budget(100_000)) ? "Y" : ".")).join("");
      expect([pattern, got]).toEqual([pattern, want]);
    }
  });
  test("case counts, / in front matches nothing, ./ is dropped, ! turns it round", async () => {
    const p = await loads({
      [`${I}/case.instructions.md`]: fm('applyTo: "**/*.ts"'),
      [`${I}/lead.instructions.md`]: fm('applyTo: "/src/*.ts"'),
      [`${I}/dot.instructions.md`]: fm('applyTo: "./src/*.ts"'),
      [`${I}/neg.instructions.md`]: fm('applyTo: "!**/*.ts"'),
      "src/U.TS": "",
      "src/a.ts": "",
      "src/a.py": "",
    });
    expect(p.at(`${I}/case.instructions.md`)!.matches).toBe(1);
    expect(p.at(`${I}/lead.instructions.md`)!.matches).toBe(0);
    expect(p.at(`${I}/dot.instructions.md`)!.matches).toBe(1);
    // Everything that isn't a .ts file: U.TS, a.py and the four instruction files.
    expect(p.at(`${I}/neg.instructions.md`)!.matches).toBe(6);
  });
});

describe("19. order when started in a subfolder", () => {
  test("both copilot-instructions.md files first, then the other names folder by folder", async () => {
    const p = await loads({ "AGENTS.md": "1\n", "CLAUDE.md": "2\n", ".github/copilot-instructions.md": "3\n", "sub/AGENTS.md": "4\n", "sub/CLAUDE.md": "5\n", "sub/.github/copilot-instructions.md": "6\n" }, { cwd: "sub" });
    expect(p.launch).toEqual([".github/copilot-instructions.md", "sub/.github/copilot-instructions.md", "AGENTS.md", "CLAUDE.md", "sub/AGENTS.md", "sub/CLAUDE.md"]);
  });
});

describe("what was confirmed stops being called assumed", () => {
  test("CLAUDE.md, GEMINI.md, .claude/CLAUDE.md and .claude/rules are tested, with the version", async () => {
    const p = await loads({ "CLAUDE.md": "a\n", "GEMINI.md": "b\n", ".claude/CLAUDE.md": "c\n", [`${R}/r.md`]: "d\n", "AGENTS.md": "e\n", ".github/copilot-instructions.md": "f\n", "sub/CLAUDE.md": "g\n" });
    for (const s of p.steps) {
      expect([s.path, s.basis]).toEqual([s.path, "canary"]);
      expect(s.source).toMatch(/confirmed with a canary on copilot CLI 1\.0\.129 \(headless, macOS\), 2026-12-31/);
    }
    expect(p.notes.join(" ")).toMatch(/Copilot CLI 1\.0\.129/);
    expect(p.notes.join(" ")).toMatch(/VS Code and the cloud agent/);
    expect(p.notes.join(" ")).not.toMatch(/marked assumed/);
  });
  test("CLAUDE.local.md is still only the old VS Code harness", async () => {
    const p = await loads({ "CLAUDE.local.md": "x\n" });
    expect(p.at("CLAUDE.local.md")).toMatchObject({ trigger: "setting", counted: false });
  });
});

describe("the line reader", () => {
  const read = (text: string) => copilotFields(analyse({ rel: `${I}/p.instructions.md`, abs: "/x", real: "/x", buf: Buffer.from(text), root: { real: "/", extra: false } } as never, "p"));
  test("lists, comments, quotes", () => {
    expect(read('---\napplyTo:\n  - "**/*.ts"\n  - src/**\nexcludeAgent: code-review # not the cloud one\n---\n').values).toEqual({ applyTo: ["**/*.ts", "src/**"], excludeAgent: ["code-review"] });
    expect(read("---\napplyTo: ['a', \"b\"]\n---\n").values).toEqual({ applyTo: ["a", "b"] });
    expect(read("---\napplyTo : x\n---\n").values).toEqual({ applyTo: ["x"] });
    expect(read("---\napplyTo:x\n---\n").values).toEqual({});
    expect(read("---\napplyTo: ~\n---\n").values).toEqual({ applyTo: [] });
  });
  test("a huge or hostile block costs little and gives nothing odd", () => {
    const t0 = performance.now();
    expect(read(`---\napplyTo: ${" ".repeat(2_000_000)}\n---\n`).values).toEqual({ applyTo: [] });
    expect(read(`---\napplyTo: ${"a #".repeat(700_000)}\n---\n`).values.applyTo).toHaveLength(1);
    expect(read(`---\n${"x: 1\n".repeat(1_500_000)}applyTo: late\n---\n`).block).toBe(false);
    expect(read(`---\napplyTo: [${"a,".repeat(500_000)}]\n---\n`).values.applyTo!.length).toBeLessThanOrEqual(200);
    expect(read("---\n__proto__: x\nconstructor: y\napplyTo: z\n---\n").values).toEqual({ applyTo: ["z"] });
    expect(performance.now() - t0).toBeLessThan(3_000);
  });
});

// A second round of runs on the same day (probe1.mjs in the lab folder), for things the first left open.
describe("second round of runs", () => {
  test("valid YAML is read as YAML: a flow list with braces, a folded value, a quoted key, a comment, a tab", async () => {
    const p = await loads({
      [`${I}/flow.instructions.md`]: fm('applyTo: ["**/*.{ts,py}"]'),
      [`${I}/fold.instructions.md`]: fm("applyTo: >-\n  **/*.ts"),
      [`${I}/qkey.instructions.md`]: fm('"applyTo": "**/*.ts"'),
      [`${I}/cmt.instructions.md`]: fm('applyTo: "**/*.ts" # ts only'),
      [`${I}/tab.instructions.md`]: fm('applyTo:\t"**/*.ts"'),
      "src/a.ts": "",
      "src/a.py": "",
    });
    expect(p.at(`${I}/flow.instructions.md`)).toMatchObject({ trigger: "on-match", patterns: ["**/*.{ts,py}"], matches: 2 });
    for (const n of ["fold", "qkey", "cmt", "tab"]) expect([n, p.at(`${I}/${n}.instructions.md`)!.trigger, p.at(`${I}/${n}.instructions.md`)!.matches]).toEqual([n, "on-match", 1]);
  });
  test("no fields, so the whole file at launch: closed with ..., or no space after the colon", async () => {
    const p = await loads({ [`${I}/dots.instructions.md`]: '---\napplyTo: "**/*.ts"\n...\nbody\n', [`${I}/nospace.instructions.md`]: fm('applyTo:"**/*.ts"'), "src/a.ts": "" });
    for (const n of ["dots", "nospace"]) expect([n, p.at(`${I}/${n}.instructions.md`)!.trigger, p.at(`${I}/${n}.instructions.md`)!.counted]).toEqual([n, "launch", true]);
  });
  test("patterns with .., ~ or ${ match nothing", async () => {
    const p = await loads({ [`${I}/up.instructions.md`]: fm('applyTo: "src/../src/*.ts"'), [`${I}/var.instructions.md`]: fm('applyTo: "~/x, ${ws}/src/*.ts"'), "src/a.ts": "" });
    expect(p.at(`${I}/up.instructions.md`)!.matches).toBe(0);
    expect(p.at(`${I}/var.instructions.md`)!.matches).toBe(0);
  });
  test("an import that would pass 524,288 bytes is left out, and the ones after it still load", async () => {
    const p = await loads({ "AGENTS.md": "top\n@a.md\n@b.md\n@c.md\n", "a.md": "a".repeat(300_000), "b.md": "b".repeat(300_000), "c.md": "c\n" });
    expect(p.steps.filter((s) => s.kind === "import").map((s) => s.path)).toEqual(["a.md", "c.md"]);
  });
  test("always-on instructions come before always-on rules", async () => {
    const p = await loads({ [`${R}/a.md`]: "a\n", [`${I}/s.instructions.md`]: "s\n", [`${R}/z.md`]: "z\n", "AGENTS.md": "x\n" });
    expect(p.launch).toEqual(["AGENTS.md", `${I}/s.instructions.md`, `${R}/a.md`, `${R}/z.md`]);
  });
});

describe("input nobody should write", () => {
  test("an import cycle loads each file once", async () => {
    const p = await loads({ "AGENTS.md": "top\n@a.md\n", "a.md": "a\n@b.md\n", "b.md": "b\n@a.md\n@AGENTS.md\n" });
    expect(p.steps.filter((s) => s.trigger === "launch" && s.counted).map((s) => s.path)).toEqual(["AGENTS.md", "a.md", "b.md"]);
  });
  test("a 10 MB instructions file whose frontmatter never closes is sent whole, quickly", async () => {
    const t0 = performance.now();
    const p = await loads({ [`${I}/big.instructions.md`]: `---\napplyTo: "**/*.ts"\n${"word ".repeat(2_000_000)}`, [`${R}/lines.md`]: `---\n${"k: v\n".repeat(1_600_000)}paths: "**/*.ts"\n---\nbody\n`, "a.ts": "" });
    expect(p.at(`${I}/big.instructions.md`)).toMatchObject({ trigger: "launch", counted: true });
    expect(p.at(`${I}/big.instructions.md`)!.tokens).toBeGreaterThan(2_000_000);
    // Past the 2,000 lines asitis reads of a block, it's taken as having no fields.
    expect(p.at(`${R}/lines.md`)).toMatchObject({ trigger: "launch", counted: true });
    expect(performance.now() - t0).toBeLessThan(10_000);
  });
  test("odd field values and patterns give an answer, not a crash", async () => {
    const braces = "{a,b}".repeat(8);
    const p = await loads({
      [`${I}/n.instructions.md`]: fm("applyTo: 5\nexcludeAgent: 7"),
      [`${I}/m.instructions.md`]: fm("applyTo:\n  a: b\nexcludeAgent:\n  cloud-agent: yes"),
      [`${I}/proto.instructions.md`]: fm('__proto__: {applyTo: "x"}\nconstructor: 1'),
      [`${I}/wide.instructions.md`]: fm(`applyTo: "${braces}/**"`),
      [`${I}/long.instructions.md`]: fm(`applyTo: "${"a/".repeat(400)}*.ts"`),
      [`${I}/pipe.instructions.md`]: fm('applyTo: "**/*.ts"\ndescription: "a | b\\n| c | d |"'),
      "a.ts": "",
    });
    for (const n of ["n", "m", "proto"]) expect([n, p.at(`${I}/${n}.instructions.md`)!.trigger, p.at(`${I}/${n}.instructions.md`)!.counted]).toEqual([n, "launch", true]);
    // More alternatives or characters than asitis works out: no count, and no claim that nothing matches.
    for (const n of ["wide", "long"]) expect(p.at(`${I}/${n}.instructions.md`)).toMatchObject({ trigger: "on-match", matches: null });
    expect(p.at(`${I}/pipe.instructions.md`)).toMatchObject({ trigger: "on-match", matches: 1 });
    const text = (await cli(["loads", ".", "--tool", "copilot"], p.root)).out;
    expect(text).not.toMatch(/\| c \| d \|/);
    const why = await cli(["why", `${I}/wide.instructions.md`, "--tool", "copilot"], p.root);
    expect(why.err).toBe("");
    expect(why.out).toMatch(/^Copilot +Later/m);
  });
  test("a link out of the project isn't loaded", async () => {
    const p = await loads({ "AGENTS.md": { link: "../outside-agents.md" }, [`${R}/a.md`]: { link: "../../../outside-rule.md" } });
    expect(p.totals.launchSteps).toBe(0);
  });
});

describe("why", () => {
  test("one Copilot row for an ordinary file, in text and JSON", async () => {
    const root = temp({ [`${I}/a.instructions.md`]: fm('applyTo: "**/*.ts"'), "src/a.ts": "" });
    const t = await cli(["why", `${I}/a.instructions.md`], root);
    expect(t.out).toMatch(/^Copilot +Later +when it views a file matching \*\*\/\*\.ts \(1 file matches now\)$/m);
    expect(t.out).not.toMatch(/VS Code, cloud agent/);
    const j = JSON.parse((await cli(["why", `${I}/a.instructions.md`, "--format", "json"], root)).out);
    const c = j.agents.filter((a: { tool: string }) => a.tool === "copilot");
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ answer: "later", basis: "tested", matches: 1 });
    expect(c[0].surface).toBeUndefined();
    expect(c[0].otherSurfaces).toBeUndefined();
  });
  test("a file with no applyTo: the CLI row and the docs row", async () => {
    const root = temp({ [`${I}/a.instructions.md`]: "Use tabs.\n" });
    const t = await cli(["why", `${I}/a.instructions.md`], root);
    expect(t.out).toMatch(/^Copilot CLI +Yes +when a session starts/m);
    expect(t.out).toMatch(/^VS Code, cloud agent +Can't tell +.*no default pattern/m);
    const j = JSON.parse((await cli(["why", `${I}/a.instructions.md`, "--format", "json"], root)).out);
    const c = j.agents.filter((a: { tool: string }) => a.tool === "copilot");
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ tool: "copilot", answer: "yes", basis: "tested", surface: "cli" });
    expect(c[0].otherSurfaces).toEqual([expect.objectContaining({ surfaces: ["vscode", "cloud-agent"], answer: "unknown" })]);
  });
  test("a pattern with no slash: Later for the CLI, Not now by the docs, and no headline that says it doesn't load", async () => {
    const root = temp({ [`${I}/a.instructions.md`]: fm('applyTo: "*.py"'), "src/a.py": "" });
    const t = await cli(["why", `${I}/a.instructions.md`], root);
    expect(t.out).toMatch(/^Copilot CLI +Later +when it views a file matching \*\.py \(1 file matches now\)$/m);
    expect(t.out).toMatch(/^VS Code, cloud agent +Not now +.*root folder only/m);
    expect(t.out).not.toMatch(/so it doesn't load/);
  });
  test("the MCP tool says the same as the CLI", async () => {
    const root = temp({ [`${I}/a.instructions.md`]: "Use tabs.\n", [`${I}/b.instructions.md`]: fm('applyTo: "*.py"'), "src/a.py": "" });
    const c = await connect([root]);
    try {
      for (const f of ["a", "b"]) {
        const file = `${I}/${f}.instructions.md`;
        const viaCli = JSON.parse((await cli(["why", file, "--format", "json"], root)).out);
        const viaMcp = await c.call("load_plan", { file });
        expect(viaMcp.isError).toBe(false);
        expect((viaMcp.structured as { agents: unknown[] }).agents).toEqual(viaCli.agents);
      }
      const loadsCli = JSON.parse((await cli(["loads", ".", "--tool", "copilot", "--format", "json"], root)).out);
      const loadsMcp = await c.call("load_plan", { tool: "copilot" });
      expect((loadsMcp.structured as { tools: unknown[] }).tools).toEqual(loadsCli.tools);
      expect(loadsMcp.text).toMatch(/VS Code and the cloud agent \(their docs, not run\)/);
    } finally {
      await c.close();
    }
  });
});

describe("loads text", () => {
  test("the second line is only under a step that differs", async () => {
    const root = temp({ "AGENTS.md": "a\n", [`${I}/a.instructions.md`]: "Use tabs.\n", [`${I}/t.instructions.md`]: fm('applyTo: "**/*.ts"'), "x.ts": "" });
    const t = await cli(["loads", ".", "--tool", "copilot"], root);
    expect(t.out.match(/VS Code and the cloud agent \(their docs, not run\)/g)).toHaveLength(1);
    expect(t.out).toMatch(/a\.instructions\.md, about \d+ tokens?, no applyTo, so Copilot CLI sends the whole file\n +VS Code and the cloud agent \(their docs, not run\): can't tell/);
    expect(t.out).not.toMatch(/\(assumed\)/);
  });
});

describe("budget", () => {
  test("counts what the CLI sends at launch, and the JSON keeps its shape", async () => {
    const root = temp({ "AGENTS.md": "agents file\n", [`${I}/a.instructions.md`]: "Use tabs for indentation in every file.\n", [`${I}/s.instructions.md`]: fm('applyTo: "**"', "Everything.\n"), [`${I}/t.instructions.md`]: fm('applyTo: "**/*.ts"', "TS only.\n") });
    const j = JSON.parse((await cli(["budget", "--format", "json"], root)).out);
    const c = j.tools.find((t: { tool: string }) => t.tool === "copilot");
    expect(Object.keys(c).sort()).toEqual(["entries", "entryCount", "tokens", "tool", "warnings"]);
    expect(c.entries.map((e: { path: string }) => e.path)).toEqual(["AGENTS.md", `${I}/a.instructions.md`, `${I}/s.instructions.md`, expect.stringMatching(/^Table of path-scoped/)]);
    expect(c.tokens).toBe(c.entries.reduce((n: number, e: { tokens: number }) => n + e.tokens, 0));
    for (const e of c.entries) expect(Object.keys(e).every((k) => ["path", "tokens", "note", "depth"].includes(k))).toBe(true);
  });
});

describe("lint rules that leaned on the old model", () => {
  const lint = async (files: Files): Promise<Array<{ ruleId: string; severity: string; message: string; path: string }>> => {
    const root = temp(files);
    const r = await cli(["lint", "--format", "json"], root);
    return JSON.parse(r.out).findings;
  };
  test("missing-applyTo stays a warning and says what the CLI and VS Code each do", async () => {
    const f = (await lint({ [`${I}/a.instructions.md`]: "Use tabs.\n" })).filter((x) => x.ruleId === "missing-applyTo");
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe("warning");
    expect(f[0]!.message).toMatch(/Copilot CLI 1\.0\.129 sends the whole file in every session/);
    expect(f[0]!.message).toMatch(/VS Code/);
    expect(f[0]!.message).not.toMatch(/docs don't say what happens/);
  });
  test("the root-only note for applyTo names the CLI, and Cursor's is as it was", async () => {
    const f = await lint({ [`${I}/a.instructions.md`]: fm('applyTo: "*.py"'), ".cursor/rules/a.mdc": fm('globs: "*.py"\nalwaysApply: false'), "src/a.py": "" });
    const copilot = f.find((x) => x.ruleId === "path-rule-matches-nothing" && x.path.endsWith("a.instructions.md"))!;
    expect(copilot.severity).toBe("note");
    expect(copilot.message).toMatch(/Copilot CLI 1\.0\.129 applies applyTo "\*\.py" at any depth/);
    expect(copilot.message).toMatch(/GitHub's and VS Code's docs say a pattern without a slash is for the root folder only/);
    expect(copilot.message).toMatch(/'\*\*\/\*\.py'/);
    const cursor = f.find((x) => x.ruleId === "path-rule-matches-nothing" && x.path.endsWith("a.mdc"))!;
    expect(cursor.message).toMatch(/where Cursor's docs say it looks: a pattern without a slash is for the root folder only/);
  });
  test("unquoted applyTo is a warning that says the CLI reads it; other broken YAML stays an error", async () => {
    const f = await lint({ [`${I}/u.instructions.md`]: "---\napplyTo: **/*.ts\n---\nbody\n", [`${I}/bad.instructions.md`]: "---\ndescription: [unclosed\n---\nbody\n", "a.ts": "" });
    const u = f.find((x) => x.ruleId === "frontmatter-yaml" && x.path.endsWith("u.instructions.md"))!;
    expect(u.severity).toBe("warning");
    expect(u.message).toMatch(/Copilot CLI 1\.0\.129 still reads applyTo/);
    expect(u.message).toMatch(/quotes/);
    const bad = f.find((x) => x.ruleId === "frontmatter-yaml" && x.path.endsWith("bad.instructions.md"))!;
    expect(bad.severity).toBe("error");
    // The file has an applyTo the CLI reads, so it isn't "missing".
    expect(f.some((x) => x.ruleId === "missing-applyTo" && x.path.endsWith("u.instructions.md"))).toBe(false);
  });
});


// From the review of 0.6.0: these were dropped without a word.
describe("an instruction file that is a link asitis doesn't open", () => {
  test("to a file in the project that isn't markdown: listed, not counted, with a warning", async () => {
    const p = await loads({ ".rules": "Use tabs.\n", "AGENTS.md": { link: ".rules" }, ".github/copilot-instructions.md": { link: "../.rules" } });
    for (const f of ["AGENTS.md", ".github/copilot-instructions.md"]) expect(p.at(f), f).toMatchObject({ kind: "missing", trigger: "launch", counted: false, tokens: 0, basis: "assumed" });
    expect(p.warnings.join("\n")).toMatch(/AGENTS\.md is a link to \.rules, which isn't markdown/);
    expect(p.totals.launchTokens).toBe(0);
  });
  test("to a file outside the project: not loaded, and the list says why", async () => {
    const p = await loads({ "AGENTS.md": { link: "../out-of-here.md" } });
    expect(p.at("AGENTS.md")).toBeUndefined();
    expect(p.no("AGENTS.md")).toMatch(/outside the project folder/);
  });
});

describe("a 0.5.1 baseline still matches", () => {
  test("frontmatter-yaml on applyTo: **/*.ts keeps the line and fingerprint 0.5.1 gave it", async () => {
    const root = temp({ [`${I}/ts.instructions.md`]: "---\ndescription: ts rules\napplyTo: **/*.ts\n---\nUse strict mode.\n" });
    const r = await cli(["lint", "--format", "json"], root);
    const f = (JSON.parse(r.out).findings as Array<{ ruleId: string; line: number; severity: string; fingerprint: string }>).find((x) => x.ruleId === "frontmatter-yaml")!;
    // The fingerprint is what 0.5.1 printed for this file.
    expect(f).toMatchObject({ line: 1, severity: "warning" });
    expect(f.fingerprint.startsWith("34a535b726da")).toBe(true);
  });
});

describe("budget says one thing about a file with no applyTo", () => {
  test("the size list doesn't call it on match when the Copilot total counts it at launch", async () => {
    const root = temp({ [`${I}/a.instructions.md`]: "plain rules\n", [`${I}/b.instructions.md`]: fm('applyTo: "src/**"') });
    const out = (await cli(["budget"], root)).out;
    expect(out).toMatch(/a\.instructions\.md: about \d+ tokens?, Copilot scoped instructions, loads at launch in Copilot CLI/);
    expect(out).toMatch(/b\.instructions\.md: about \d+ tokens?, Copilot scoped instructions, loads on match/);
  });
});

describe("several patterns that each mean every file", () => {
  test("'**,**/*' and ['**', '**'] load at launch; one real pattern among them doesn't", async () => {
    const p = await loads({ "src/a.ts": "", [`${I}/a.instructions.md`]: fm("applyTo: '**,**/*'"), [`${I}/b.instructions.md`]: fm("applyTo: ['**', '**']"), [`${I}/c.instructions.md`]: fm("applyTo: '**,src/**'") });
    expect(p.at(`${I}/a.instructions.md`)).toMatchObject({ trigger: "launch", counted: true });
    expect(p.at(`${I}/b.instructions.md`)).toMatchObject({ trigger: "launch", counted: true });
    expect(p.at(`${I}/c.instructions.md`)).toMatchObject({ trigger: "on-match" });
  });
});

// Every spelling recorded from the real CLI (test/data/copilot-imports-1.0.129.json).
describe("imports, as Copilot CLI 1.0.129 read them", () => {
  const data = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "data", "copilot-imports-1.0.129.json"), "utf8")) as { rows: Array<[string, string[]]> };
  test(`${data.rows.length} recorded forms`, async () => {
    const wrong: string[] = [];
    // The forms were recorded on a Mac. @B.MD finds b.md only where the disk ignores case, and on Windows a
    // backslash separates folders, so what "@b.md\\" does there isn't known.
    const probe = temp({ "b.md": "b\n" });
    const ignoresCase = existsSync(path.join(probe, "B.MD"));
    for (const [text, recorded] of data.rows) {
      if (process.platform === "win32" && text.includes("@b.md\\")) continue;
      const want = text.includes("@B.MD") && !ignoresCase ? [] : recorded;
      const p = await loads({ "AGENTS.md": `${text}\nlast\n`, "b.md": "b\n", "c.md": "c\n", notes: "n\n", "notes.txt": "n\n", "d.json": "{}\n", "docs/x.md": "x\n", "docs/n": "n\n", "sub/k.md": "k\n" });
      const got = p.steps.filter((s) => s.kind === "import" && s.trigger === "launch").map((s) => s.path).sort();
      if (JSON.stringify(got) !== JSON.stringify([...want].sort())) wrong.push(`${JSON.stringify(text)}: want ${want.join(",") || "nothing"}, got ${got.join(",") || "nothing"}`);
    }
    expect(wrong).toEqual([]);
  });
});
