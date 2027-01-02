// What Gemini CLI 0.74.1 sends, from runs of the real CLI (gemini -p, macOS, 31 December 2026) against a scripted
// model on localhost. Each case below was run there. Interactive mode, Linux and Windows weren't.
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { connect, tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

type Files = Record<string, string>;
/** The project is <temp>/w/repo, so "../x" in `files` is a file outside it. "->" starts a symlink. */
function repo(files: Files, git = true): string {
  const t = tempDir("asitis-gemini-");
  temps.push(t.cleanup);
  const dir = path.join(t.dir, "w/repo");
  mkdirSync(git ? path.join(dir, ".git") : dir, { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    if (body.startsWith("->")) symlinkSync(body.slice(2), abs);
    else writeFileSync(abs, body);
  }
  return realpathSync(dir);
}
async function cli(cwd: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const io: CliIO = { out: (s) => void (out += s), err: (s) => void (err += s), cwd, nodeVersion: process.versions.node, debug: false };
  return { code: await run(args, io), get out() { return out; }, get err() { return err; } };
}
interface Step { path: string; kind: string; trigger: string; counted: boolean; tokens: number; basis: string; note?: string; scope: string }
interface Plan { steps: Step[]; skipped: Array<{ path: string; reason: string }>; warnings: string[]; notes: string[]; totals: { launchTokens: number } }
const loads = async (cwd: string, from = "."): Promise<Plan> => {
  const r = await cli(cwd, ["loads", from, "--tool", "gemini-cli", "--format", "json"]);
  expect(r.err).toBe("");
  return (JSON.parse(r.out) as { tools: Plan[] }).tools[0]!;
};
const bare = (p: string): string => p.replace(/ \(symlink to .*\)$/, "");
const real = (s: Step): boolean => s.kind === "file" || s.kind === "import";
/** Paths that load at launch, in order, once per time they are sent. */
const launch = (p: Plan): string[] => p.steps.filter((s) => real(s) && s.trigger === "launch" && s.counted).map((s) => bare(s.path));
const later = (p: Plan): string[] => p.steps.filter((s) => real(s) && s.trigger === "on-read").map((s) => bare(s.path));
const why = async (cwd: string, file: string, ...args: string[]): Promise<{ answer: string; detail: string; basis: string | null }> => {
  const r = await cli(cwd, ["why", file, "--tool", "gemini-cli", "--format", "json", ...args]);
  expect(r.err).toBe("");
  return (JSON.parse(r.out) as { agents: Array<{ answer: string; detail: string; basis: string | null }> }).agents[0]!;
};
interface Finding { ruleId: string; severity: string; path: string; line: number; message: string }
const lint = async (cwd: string, file = "GEMINI.md"): Promise<Finding[]> => {
  const r = await cli(cwd, ["lint", "--format", "json"]);
  return (JSON.parse(r.out) as { findings: Finding[] }).findings.filter((f) => bare(f.path) === file && /import|unlinted/.test(f.ruleId));
};
const settings = (context: unknown): string => JSON.stringify({ context });

describe("a GEMINI.md asitis doesn't open", () => {
  test("a link to a file that isn't markdown loads, and loads says so without counting it", async () => {
    const cwd = repo({ "rules.txt": "SECRETWORD\n", "GEMINI.md": "->rules.txt" });
    const p = await loads(cwd);
    expect(p.steps).toEqual([expect.objectContaining({ path: "GEMINI.md", kind: "missing", trigger: "launch", counted: false, note: expect.stringMatching(/rules\.txt, which isn't markdown.*Gemini CLI loads it.*isn't counted/) })]);
    expect(p.warnings.join()).toMatch(/GEMINI\.md is a link to rules\.txt/);
    expect(await why(cwd, "GEMINI.md")).toMatchObject({ answer: "yes", basis: "tested" });
    expect((await cli(cwd, ["loads", "--all"])).out + (await cli(cwd, ["budget"])).out).not.toContain("SECRETWORD");
  });
  test("a link out of the project loads too; where it points stays unsaid", async () => {
    const cwd = repo({ "../out/secret-name.md": "SECRETWORD\n", "GEMINI.md": "->../out/secret-name.md", "sub/GEMINI.md": "->../../out/secret-name.md" });
    const r = await cli(cwd, ["loads", "--tool", "gemini-cli"]);
    expect(r.out).toMatch(/At launch, but not counted[^]*GEMINI\.md: a link to a file outside the project folder/);
    expect(r.out).toMatch(/Later[^]*sub\/GEMINI\.md: a link to a file outside the project folder/);
    expect(r.out).not.toMatch(/secret-name|SECRETWORD/);
    expect((await cli(cwd, ["why", "GEMINI.md"])).err).toMatch(/points outside the root folder.*Gemini CLI follows such a link and loads the file/);
  });
  test("a link to nothing isn't listed", async () => {
    expect((await loads(repo({ "GEMINI.md": "->gone.md" }))).steps).toEqual([]);
  });
});

describe(".gemini/settings.json", () => {
  test.each([
    ["a name", { "GEMINI.md": "g\n", "AGENTS.md": "a\n" }, { fileName: "AGENTS.md" }, ["AGENTS.md", "GEMINI.md"]],
    ["two names", { "GEMINI.md": "g\n", "AGENTS.md": "a\n", "CLAUDE.md": "c\n" }, { fileName: ["CLAUDE.md", " AGENTS.md "] }, ["AGENTS.md", "CLAUDE.md", "GEMINI.md"]],
    ["a path", { ".github/copilot-instructions.md": "@i.md\n", ".github/i.md": "i\n" }, { fileName: ".github/copilot-instructions.md" }, [".github/copilot-instructions.md", ".github/i.md"]],
    ["the same file twice through a link", { "GEMINI.md": "g\n", "AGENTS.md": "->GEMINI.md" }, { fileName: "AGENTS.md" }, ["AGENTS.md"]],
    ["named and imported", { "GEMINI.md": "@AGENTS.md\n", "AGENTS.md": "a\n" }, { fileName: "AGENTS.md" }, ["AGENTS.md", "GEMINI.md", "AGENTS.md"]],
    ["an empty name", { "GEMINI.md": "g\n", "AGENTS.md": "a\n" }, { fileName: "" }, ["GEMINI.md"]],
    ["a folder in the project", { "GEMINI.md": "g\n", "b/GEMINI.md": "b\n", "b/c/GEMINI.md": "c\n" }, { includeDirectories: ["b"] }, ["GEMINI.md", "b/GEMINI.md"]],
    ["flat imports", { "GEMINI.md": "@a.md\n@b.md\n@a.md\n", "a.md": "@z.md\n", "b.md": "@z.md\n", "z.md": "z\n" }, { importFormat: "flat" }, ["GEMINI.md", "a.md", "z.md", "b.md"]],
  ])("%s", async (_name, files, context, want) => {
    const p = await loads(repo({ ...(files as unknown as Files), ".gemini/settings.json": settings(context) }));
    expect(launch(p)).toEqual(want);
  });
  test("a named file in a subfolder loads later, with GEMINI.md there", async () => {
    const cwd = repo({ "s/AGENTS.md": "a\n", "s/GEMINI.md": "g\n", "s/.x/N.md": "@i.md\n", "s/.x/i.md": "i\n", ".gemini/settings.json": settings({ fileName: ["AGENTS.md", ".x/N.md"] }) });
    expect(later(await loads(cwd)).sort()).toEqual(["s/.x/N.md", "s/.x/i.md", "s/AGENTS.md", "s/GEMINI.md"]);
    expect(await why(cwd, "s/AGENTS.md")).toMatchObject({ answer: "later" });
  });
  test("only the start folder's file counts", async () => {
    const cwd = repo({ "AGENTS.md": "a\n", "a/x.md": "x\n", ".gemini/settings.json": settings({ fileName: "AGENTS.md" }) });
    expect(await why(cwd, "AGENTS.md")).toMatchObject({ answer: "yes" });
    expect(await why(cwd, "AGENTS.md", "--from", "a")).toMatchObject({ answer: "no" });
    expect((await loads(cwd, "a")).notes.join(" ")).toMatch(/\.gemini\/settings\.json.*only the start folder's/);
  });
  test("markers of your own that aren't found: the note is about them, not about .git", async () => {
    const p = await loads(repo({ "GEMINI.md": "g\n", ".gemini/settings.json": settings({ memoryBoundaryMarkers: [".nothere"] }) }));
    expect(p.notes.join("\n")).toMatch(/None of the memoryBoundaryMarkers/);
    expect(p.notes.join("\n")).not.toMatch(/No \.git folder/);
  });
  test("memoryBoundaryMarkers moves the folder where the search and the imports stop", async () => {
    const at = (m: unknown): Files => ({ "GEMINI.md": "g\n", "s.md": "s\n", "a/.root": "", "a/GEMINI.md": "a\n", "a/b/GEMINI.md": "@../../s.md\n", "a/b/.gemini/settings.json": settings({ memoryBoundaryMarkers: m }) });
    expect(launch(await loads(repo(at([])), "a/b"))).toEqual(["a/b/GEMINI.md"]);
    expect(launch(await loads(repo(at([".root"])), "a/b"))).toEqual(["a/GEMINI.md", "a/b/GEMINI.md"]);
    expect(launch(await loads(repo(at([".git"])), "a/b"))).toEqual(["GEMINI.md", "a/GEMINI.md", "a/b/GEMINI.md", "s.md"]);
  });
  test("a folder outside the project is mentioned, not opened, and one that isn't there is a warning", async () => {
    const p = await loads(repo({ "../lib/GEMINI.md": "SECRETWORD\n", "GEMINI.md": "g\n", ".gemini/settings.json": settings({ includeDirectories: ["../lib", "gone"] }) }));
    expect(launch(p)).toEqual(["GEMINI.md"]);
    expect(p.notes.join(" ")).toMatch(/includeDirectories.*1 folder outside the project/);
    expect(p.warnings.join(" ")).toMatch(/includeDirectories.*isn't there.*stops with an error/);
    expect(JSON.stringify(p)).not.toContain("SECRETWORD");
  });
  test.each([
    ["not JSON", '{"context": ', /can't be parsed.*stops with an error/],
    ["a trailing comma", '{"context": {"fileName": "AGENTS.md",}}', /can't be parsed/],
    ["a number for a name", settings({ fileName: 5 }), /fileName.*stops with an error/],
    ["a deep nest", "[".repeat(100_000), /can't be parsed/],
  ])("%s: a warning, and the defaults", async (_n, body, want) => {
    const cwd = repo({ "GEMINI.md": "g\n", "AGENTS.md": "a\n", ".gemini/settings.json": body as string });
    const p = await loads(cwd);
    expect(launch(p)).toEqual(["GEMINI.md"]);
    expect(p.warnings.join(" ")).toMatch(want as RegExp);
    expect((await why(cwd, "AGENTS.md")).answer).toBe("depends");
  });
  test("comments are fine, and a // inside a string isn't one", async () => {
    expect(launch(await loads(repo({ "AGENTS.md": "a\n", ".gemini/settings.json": '{ // c\n "u": "http://x", /* d */ "context": {"fileName": "AGENTS.md"} }' })))).toEqual(["AGENTS.md"]);
  });
  test("a name from the environment is unknown, and nothing else in the file is shown", async () => {
    const cwd = repo({ "GEMINI.md": "g\n", "AGENTS.md": "a\n", ".gemini/settings.json": JSON.stringify({ context: { fileName: "$TOKENNAME" }, mcpServers: { s: { env: { KEY: "SECRETWORD" } } } }) });
    const out = (await cli(cwd, ["loads", "--all"])).out + JSON.stringify(await why(cwd, "AGENTS.md")) + (await cli(cwd, ["budget"])).out;
    expect(out).toMatch(/environment variable/);
    expect(out).not.toMatch(/SECRETWORD|TOKENNAME/);
    expect((await why(cwd, "AGENTS.md")).answer).toBe("depends");
  });
  test("names can't lead out of the project, or to a file asitis never reads", async () => {
    const cwd = repo({ "../o.md": "SECRETWORD\n", ".env": "K=SECRETWORD\n", "GEMINI.md": "g\n", ".gemini/settings.json": settings({ fileName: ["../o.md", ".env", "/etc/hosts", "."] }) });
    const p = await loads(cwd);
    expect(launch(p)).toEqual(["GEMINI.md"]);
    expect(JSON.stringify(p)).not.toContain("SECRETWORD");
    expect(p.warnings.join(" ")).toMatch(/\.env.*Gemini CLI loads it/);
  });
  test("thousands of names stay bounded", async () => {
    const t = Date.now();
    const p = await loads(repo({ "GEMINI.md": "g\n", ".gemini/settings.json": settings({ fileName: Array.from({ length: 20_000 }, (_, i) => `n${i}.md`) }) }));
    expect(launch(p)).toEqual(["GEMINI.md"]);
    expect(p.notes.join(" ")).toMatch(/context\.fileName \(50 of 20,000\)/);
    expect(Date.now() - t).toBeLessThan(5_000);
  });
  test(".gemini/system.md is only for GEMINI_SYSTEM_MD, and a .env file is never opened or quoted", async () => {
    const p = await loads(repo({ "GEMINI.md": "g\n", ".gemini/system.md": "sys\n", ".gemini/.env": "GEMINI_SYSTEM_MD=SECRETWORD\n" }));
    expect(p.steps).toContainEqual(expect.objectContaining({ path: ".gemini/system.md", trigger: "setting", counted: false }));
    expect(p.notes.join(" ")).toMatch(/GEMINI_SYSTEM_MD/);
    expect(JSON.stringify(p)).not.toContain("SECRETWORD");
  });
});

describe("how often an import is sent", () => {
  test.each<[string, Files, string[]]>([
    ["the same import twice", { "GEMINI.md": "@a.md\n@a.md\n", "a.md": "a\n" }, ["GEMINI.md", "a.md", "a.md"]],
    ["two files that import one", { "GEMINI.md": "@a.md\n@b.md\n", "a.md": "@z.md\n", "b.md": "@z.md\n", "z.md": "z\n" }, ["GEMINI.md", "a.md", "z.md", "b.md", "z.md"]],
    ["itself", { "GEMINI.md": "@GEMINI.md\n" }, ["GEMINI.md", "GEMINI.md"]],
    ["a cycle back to it", { "GEMINI.md": "@a.md\n", "a.md": "@GEMINI.md\n" }, ["GEMINI.md", "a.md", "GEMINI.md"]],
    ["a cycle below it", { "GEMINI.md": "@a.md\n", "a.md": "@b.md\n", "b.md": "@a.md\n" }, ["GEMINI.md", "a.md", "b.md"]],
    ["a file and a link to it", { "GEMINI.md": "@l.md\n@r.md\n", "l.md": "->r.md", "r.md": "r\n" }, ["GEMINI.md", "r.md", "r.md"]],
  ])("%s", async (_n, files, want) => {
    const p = await loads(repo(files));
    expect(launch(p)).toEqual(want);
    expect(p.totals.launchTokens).toBe(p.steps.filter((s) => s.counted).reduce((a, s) => a + s.tokens, 0));
  });
  test("budget counts the repeats too, for the project and for one file", async () => {
    const cwd = repo({ "GEMINI.md": "@a.md\n@a.md\n", "a.md": "word ".repeat(400) });
    const all = JSON.parse((await cli(cwd, ["budget", "--format", "json"])).out) as { tools: Array<{ tool: string; tokens: number }> };
    const one = JSON.parse((await cli(cwd, ["budget", "GEMINI.md", "--format", "json"])).out) as { totalWithImports: number };
    expect(all.tools.find((t) => t.tool === "gemini-cli")!.tokens).toBeGreaterThan(1_000);
    expect(one.totalWithImports).toBe(all.tools.find((t) => t.tool === "gemini-cli")!.tokens);
  });
  test("launch files come in the order of their paths", async () => {
    expect(launch(await loads(repo({ "GEMINI.md": "g\n", "App/GEMINI.md": "a\n" }), "App"))).toEqual(["App/GEMINI.md", "GEMINI.md"]);
  });
  test("a subfolder's GEMINI.md that was imported at launch is sent again when a file there is read", async () => {
    const files = { "GEMINI.md": "@sub/GEMINI.md\n", "sub/GEMINI.md": "s\n" };
    const p = await loads(repo(files));
    expect([launch(p), later(p)]).toEqual([["GEMINI.md", "sub/GEMINI.md"], ["sub/GEMINI.md"]]);
    expect(launch(await loads(repo(files), "sub"))).toEqual(["GEMINI.md", "sub/GEMINI.md", "sub/GEMINI.md"]);
  });
  test("b/GEMINI.md that imports a/GEMINI.md, or links to it", async () => {
    expect(later(await loads(repo({ "a/GEMINI.md": "a\n", "b/GEMINI.md": "@../a/GEMINI.md\n" })))).toEqual(["a/GEMINI.md", "b/GEMINI.md", "a/GEMINI.md"]);
    expect(later(await loads(repo({ "a/GEMINI.md": "a\n", "b/GEMINI.md": "->../a/GEMINI.md" })))).toEqual(["a/GEMINI.md", "b/GEMINI.md"]);
    // Reading in a/c brings a's in first, and that's the same file.
    expect(later(await loads(repo({ "a/GEMINI.md": "->c/GEMINI.md", "a/c/GEMINI.md": "a\n" })))).toEqual(["a/GEMINI.md"]);
    // The start folder's own file under another name is not sent twice.
    expect(later(await loads(repo({ "GEMINI.md": "g\n", "b/GEMINI.md": "->../GEMINI.md" })))).toEqual([]);
  });
});

/** [name, GEMINI.md, what of a.md, b.md, .. loads] */
const SHAPES: Array<[string, string, string[]]> = [
  ["an HTML comment", "<!-- @a.md -->\n", ["a.md"]],
  ["a comment over several lines", "<!--\nold:\n@a.md\n-->\n", ["a.md"]],
  ["frontmatter", "---\ntitle: @a.md\n---\nx\n", ["a.md"]],
  ["a ~~~ fence", "~~~\n@a.md\n~~~\n", ["a.md"]],
  ["an unclosed ``` fence", "```sh\n@a.md\n", ["a.md"]],
  ["after a quote mark", 'say "see @a.md for it"\n', ["a.md"]],
  ["an indented block", "x\n\n    @a.md\n", ["a.md"]],
  ["an HTML block", "<role>\n@a.md\n</role>\n", ["a.md"]],
  ["one stray backtick", "The ` key\n\n@a.md\n", ["a.md"]],
  ["two stray backticks around it", "The ` key\n\n@a.md\n\nanother ` key\n", []],
  ["a closed fence and code spans", "```\n@a.md\n```\n`@b.md` and ` @c.md `\n", []],
  ["a digit or _ first", "@01-a.md @_b.md @docs/01-c.md\n", ["docs/01-c.md"]],
  ["an escaped space", "@my\\ file.md\n", []],
  ["a backtick at the end", "@a.md`x`\n", []],
  ["right after a byte order mark", "﻿@a.md\nx\n", []],
  ["brackets, quotes and punctuation", "(@a.md) \"@b.md\" @c.md.\n", []],
  ["~/", "@~/a.md\n", []],
];
const TARGETS: Files = { "a.md": "a\n", "b.md": "b\n", "c.md": "c\n", "01-a.md": "x\n", "_b.md": "x\n", "docs/01-c.md": "x\n", "my file.md": "x\n" };

describe("where Gemini CLI sees an import", () => {
  test.each(SHAPES)("%s", async (_n, text, want) => {
    const p = await loads(repo({ ...TARGETS, "GEMINI.md": text }));
    expect(launch(p)).toEqual(["GEMINI.md", ...want]);
  });
  test("a commented-out import says where it is", async () => {
    expect((await loads(repo({ "a.md": "a\n", "GEMINI.md": "<!-- @a.md -->\n" }))).steps[1]!.note).toMatch(/HTML comment/);
  });
  test("Claude Code, Codex and Copilot answers don't move", async () => {
    for (const [n, text] of SHAPES.map((s) => [s[0], s[1]] as const)) {
      const cwd = repo({ ...TARGETS, "CLAUDE.md": text });
      const j = JSON.parse((await cli(cwd, ["loads", "--format", "json"])).out) as { tools: Array<Plan & { tool: string }> };
      const c = j.tools.find((t) => t.tool === "claude-code")!;
      // Nothing but a comment: Claude Code skips the file.
      if (/comment/.test(n)) { expect(launch(c), n).toEqual([]); continue; }
      // As recorded from Claude Code 2.1.357 (test/data/claude-imports-2.1.357.json): inside double quotes it
      // loads, on a line indented like code it doesn't.
      const inert = /comment|frontmatter|~~~|unclosed|indented block|HTML block|closed fence|~\//.test(n);
      if (inert) expect(launch(c), n).toEqual(["CLAUDE.md"]);
      else expect(launch(c).length, n).toBeGreaterThan(1);
    }
  });
});

describe("where an import resolves, and how far it may go", () => {
  test("from the folder of the link, not of the file behind it", async () => {
    expect(launch(await loads(repo({ "docs/AGENTS.md": "@n.md\n", "docs/n.md": "no\n", "n.md": "yes\n", "GEMINI.md": "->docs/AGENTS.md" })))).toEqual(["GEMINI.md", "n.md"]);
    expect(launch(await loads(repo({ "GEMINI.md": "@l.md\n", "l.md": "->d/r.md", "d/r.md": "@n.md\n", "d/n.md": "no\n", "n.md": "yes\n" })))).toEqual(["GEMINI.md", "d/r.md", "n.md"]);
  });
  test("not out of the Git repository of the GEMINI.md, at launch or later", async () => {
    const files = { "s.md": "s\n", "v/.git/HEAD": "x\n", "v/GEMINI.md": "@../s.md\n" };
    const at = await loads(repo(files), "v");
    expect(launch(at)).toEqual(["v/GEMINI.md"]);
    expect(at.steps[1]).toMatchObject({ kind: "missing", note: expect.stringMatching(/outside v, .*not counted/) });
    expect(later(await loads(repo(files)))).toEqual(["v/GEMINI.md"]);
    // The boundary belongs to the GEMINI.md, not to the file in between.
    expect(launch(await loads(repo({ "GEMINI.md": "@v/s.md\n", "v/.git/HEAD": "x\n", "v/s.md": "@../t.md\n", "t.md": "t\n" })))).toEqual(["GEMINI.md", "v/s.md", "t.md"]);
  });
  test("with no Git repository: the start folder only, and imports from the file's own folder down", async () => {
    const cwd = repo({ "GEMINI.md": "@docs/a.md\n", "docs/a.md": "@../b.md\n", "b.md": "b\n", "sub/GEMINI.md": "@../b.md\n" }, false);
    expect(launch(await loads(cwd))).toEqual(["GEMINI.md", "docs/a.md", "b.md"]);
    expect(later(await loads(cwd))).toEqual(["sub/GEMINI.md"]);
    const p = await loads(cwd, "sub");
    expect(launch(p)).toEqual(["sub/GEMINI.md"]);
    expect(p.skipped).toContainEqual(expect.objectContaining({ path: "GEMINI.md", reason: expect.stringMatching(/no Git repository/) }));
    expect(await why(cwd, "GEMINI.md", "--from", "sub")).toMatchObject({ answer: "no" });
  });
  test("with .git above the folder asitis was given: everything in it, and a note", async () => {
    const cwd = repo({ "../.git/HEAD": "x\n", "GEMINI.md": "g\n", "sub/GEMINI.md": "@../b.md\n", "b.md": "b\n" }, false);
    const p = await loads(cwd, "sub");
    expect(launch(p)).toEqual(["GEMINI.md", "sub/GEMINI.md", "b.md"]);
    expect(p.notes.join(" ")).toMatch(/starts above/);
  });
  test("a link that leads out of the project isn't followed", async () => {
    const p = await loads(repo({ "../o.md": "SECRETWORD\n", "GEMINI.md": "@l.md\n", "l.md": "->../o.md" }));
    expect(launch(p)).toEqual(["GEMINI.md"]);
    expect(p.steps[1]!.note).toMatch(/not counted/);
  });
  test("a folder brings in nothing, and comments in an imported file count", async () => {
    expect((await loads(repo({ "GEMINI.md": "@docs/\n", "docs/a.md": "a\n" }))).steps.filter(real)).toHaveLength(1);
    const p = await loads(repo({ "GEMINI.md": "@a.md\n", "a.md": `<!-- ${"word ".repeat(400)}-->\n` }));
    expect(p.totals.launchTokens).toBeGreaterThan(400);
  });
  test("a file asitis doesn't open may import more, so why can't say no", async () => {
    const cwd = repo({ "GEMINI.md": "@a.txt\n", "a.txt": "@b.md\n", "b.md": "b\n", "AGENTS.md": "a\n" });
    expect(await why(cwd, "AGENTS.md")).toMatchObject({ answer: "depends", detail: expect.stringMatching(/a\.txt imports it/) });
    expect((await cli(cwd, ["why", "b.md", "--tool", "gemini-cli"])).out).toMatch(/a\.txt could.*can't tell/);
  });
});

describe("a late GEMINI.md", () => {
  test("a note that a large tool result can push it out, and a warning when it's over the limit itself", async () => {
    const small = await loads(repo({ "sub/GEMINI.md": "s\n" }));
    expect(small.notes.join(" ")).toMatch(/64 KiB/);
    expect(small.warnings).toEqual([]);
    const big = await loads(repo({ "sub/GEMINI.md": "word ".repeat(14_000) }));
    expect(big.warnings.join(" ")).toMatch(/sub\/GEMINI\.md.*70,000 characters.*64 KiB/);
    expect((await loads(repo({ "GEMINI.md": "word ".repeat(14_000) }))).warnings).toEqual([]);
  });
});

describe("a name in the wrong case", () => {
  test("loads mentions gemini.md and leaves it out of the total", async () => {
    const p = await loads(repo({ "gemini.md": "g\n" }));
    expect(p.steps).toEqual([expect.objectContaining({ path: "gemini.md", trigger: "launch", counted: false, note: expect.stringMatching(/Mac or Windows/) })]);
    expect(p.totals.launchTokens).toBe(0);
    expect((await loads(repo({ "docs/gemini.md": "g\n" }))).steps).toEqual([expect.objectContaining({ path: "docs/gemini.md", trigger: "on-read", when: expect.stringMatching(/Mac or Windows/) })]);
  });
});

describe("skills and agents", () => {
  const S = ".gemini/skills/s/SKILL.md";
  test.each([
    ["an empty description", "---\nname: s\ndescription: \"\"\n---\n", "yes"],
    ["description with no value", "---\nname: s\ndescription:\n---\n", "yes"],
    ["keys in capitals", "---\nName: s\nDescription: d\n---\n", "yes"],
    ["YAML that doesn't parse", "---\nname: s\ndescription: use when: x: y\n---\n", "yes"],
    ["no description key", "---\nname: s\n---\n", "no"],
    ["no frontmatter", "text\n", "no"],
  ])("%s", async (_n, body, want) => {
    expect((await why(repo({ [S]: body as string }), S)).answer).toBe(want);
  });
  const ok = "---\nname: Deploy\ndescription: d\n---\nx\n";
  test("a hidden folder and skills.disabled keep a skill out", async () => {
    expect((await why(repo({ ".gemini/skills/.s/SKILL.md": ok }), ".gemini/skills/.s/SKILL.md")).answer).toBe("no");
    expect(await why(repo({ [S]: ok, ".gemini/settings.json": '{"skills":{"disabled":["deploy"]}}' }), S)).toMatchObject({ answer: "no", detail: expect.stringMatching(/skills\.disabled/) });
  });
  test(".gemini/agents waits for you to acknowledge the agent", async () => {
    expect(await why(repo({ ".gemini/agents/a.md": "---\nname: h\ndescription: d\n---\nb\n" }), ".gemini/agents/a.md")).toMatchObject({ answer: "depends", detail: expect.stringMatching(/acknowledge/) });
  });
});

describe("lint on GEMINI.md", () => {
  test.each<[string, string, RegExp]>([
    ["a digit first", "@01-a.md\n", /has to start with a letter, a dot or a slash.*@\.\/01-a\.md/],
    ["an escaped space", "@my\\ file.md\n", /space/],
    ["two stray backticks", "The ` key\n\n@a.md\n\nanother ` key\n", /backtick/],
    ["a byte order mark", "﻿@a.md\n", /byte order mark/],
    ["a bracket", "(@a.md)\n", /right after "\("/],
    ["a backtick at the end", "@a.md`x`\n", /`x`/],
    ["punctuation", "See @a.md.\n", /with the "\." on the end/],
  ])("%s: the file is there and doesn't load", async (_n, text, want) => {
    const f = await lint(repo({ ...TARGETS, "GEMINI.md": text }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ ruleId: "broken-import", severity: "warning" });
    expect(f[0]!.message).toMatch(want);
    expect(f[0]!.message).not.toContain("Claude");
  });
  test("quiet about imports that load, and about a missing file nobody would expect to load", async () => {
    expect(await lint(repo({ ...TARGETS, "GEMINI.md": "@a.md\n<!-- @b.md @gone.md -->\n~~~\n@gone.md\n~~~\n" }))).toEqual([]);
    expect(await lint(repo({ "docs/AGENTS.md": "x\n\n@n.md\n", "n.md": "n\n", "GEMINI.md": "->docs/AGENTS.md" }))).toEqual([]);
  });
  test("a missing import still counts, also below an imported file", async () => {
    expect((await lint(repo({ "GEMINI.md": "@gone.md\n" })))[0]).toMatchObject({ ruleId: "broken-import", severity: "warning" });
    expect((await lint(repo({ "GEMINI.md": "@l.md\n", "l.md": "->d/r.md", "d/r.md": "@n.md\n", "d/n.md": "n\n" })))[0]!.message).toMatch(/@l\.md -> @n\.md.*does not exist/);
  });
  test("an import out of the repository says what Gemini CLI does, not Claude Code", async () => {
    for (const files of [{ "GEMINI.md": "@../o.md\n", "../o.md": "o\n" }, { "s.md": "s\n", "v/.git/HEAD": "x\n", "v/GEMINI.md": "@../s.md\n" }] as Files[]) {
      const f = await lint(repo(files), files["GEMINI.md"] ? "GEMINI.md" : "v/GEMINI.md");
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({ ruleId: "import-outside-root", message: expect.stringMatching(/Gemini CLI/) });
      expect(f[0]!.message).not.toContain("Claude");
    }
  });
});

describe("hostile input", () => {
  const timed = async <T>(f: () => Promise<T>): Promise<{ v: T; ms: number }> => {
    const t = performance.now();
    return { v: await f(), ms: performance.now() - t };
  };
  test("an import bomb is cut off, and the cut is said", async () => {
    const line = (n: string): string => `@${n}.md\n`.repeat(150);
    const cwd = repo({ "GEMINI.md": line("a"), "a.md": line("b"), "b.md": line("c"), "c.md": line("d"), "d.md": line("e"), "e.md": "e\n", ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`s${i}/GEMINI.md`, "@../a.md\n".repeat(150)])) });
    const { v, ms } = await timed(() => cli(cwd, ["loads", "--tool", "gemini-cli", "--format", "json"]));
    const p = (JSON.parse(v.out) as { tools: Array<Plan & { stepCount: number }> }).tools[0]!;
    expect(p.stepCount).toBeLessThan(6_000);
    expect(p.warnings.join(" ")).toMatch(/GEMINI\.md .*more than asitis counts.*1,000 imports.*too low/);
    expect(ms).toBeLessThan(10_000);
  });
  test("a bomb of imports that don't resolve is cut off too", async () => {
    const line = (n: string): string => `@${n}.md @gone.md @docs/ @x\n`.repeat(60);
    const { ms } = await timed(() => loads(repo({ "docs/x": "", "GEMINI.md": line("a"), "a.md": line("b"), "b.md": line("c"), "c.md": line("d"), "d.md": line("e"), "e.md": line("a") })));
    expect(ms).toBeLessThan(10_000);
  });
  test.each([
    ["backticks", "` `` ``` "], ["one-backtick runs", "`a "], ["@", "@ "], ["@a.md", "@a.md\n"], ["comments", "<!-- @a.md --> "], ["open comments", "<!-- @a.md "], ["quotes", "\"@a.md "],
  ])("10 MB of %s is read in linear time", async (_n, unit) => {
    const cwd = repo({ "a.md": "a\n", "GEMINI.md": unit.repeat(Math.ceil(10_000_000 / unit.length)) });
    const { ms } = await timed(() => loads(cwd));
    expect(ms).toBeLessThan(15_000);
  });
});

describe("the CLI and the MCP server agree", () => {
  test("loads and load_plan, and why, on a project with settings, links and repeats", async () => {
    const cwd = repo({ "rules.txt": "r\n", "GEMINI.md": "@a.md\n@a.md\n<!-- @b.md -->\n", "a.md": "a\n", "b.md": "b\n", "AGENTS.md": "a\n", "sub/GEMINI.md": "->../rules.txt", ".gemini/settings.json": settings({ fileName: "AGENTS.md" }) });
    const c = await connect([cwd]);
    try {
      const mcp = (await c.call("load_plan", { tool: "gemini-cli" })).structured as { tools: Plan[] };
      const mine = await loads(cwd);
      expect(mcp.tools[0]!.steps).toEqual(mine.steps);
      expect(mcp.tools[0]!.warnings).toEqual(mine.warnings);
      for (const f of ["AGENTS.md", "b.md", "sub/GEMINI.md"]) {
        const m = (await c.call("load_plan", { tool: "gemini-cli", file: f })).structured as { agents: Array<{ answer: string; detail: string }> };
        expect(m.agents[0]).toMatchObject({ answer: (await why(cwd, f)).answer, detail: (await why(cwd, f)).detail });
      }
    } finally {
      await c.close();
    }
  });
});

describe("a context.fileName name in another case", () => {
  test("agents.md with AGENTS.md named: listed, not counted, and why says it depends", async () => {
    const cwd = repo({ "agents.md": "a\n", ".gemini/settings.json": settings({ fileName: "AGENTS.md" }) });
    const p = await loads(cwd);
    expect(p.steps.find((s) => s.path === "agents.md")).toMatchObject({ trigger: "launch", counted: false });
    expect(await why(cwd, "agents.md", "--tool", "gemini-cli")).toMatchObject({ answer: "depends" });
  });
});
