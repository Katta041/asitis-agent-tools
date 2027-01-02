// Where 0.5.1 and Claude Code 2.1.357 disagreed: 299 single-claim probes and 6,000 made-up repositories, run with
// claude -p on macOS on 31 December 2026 and 1 January 2027. The import forms are in test/data/claude-imports-2.1.357.json.
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { analyse, type Doc } from "../src/doc.js";
import { importsOf, rulePatterns } from "../src/load/files.js";
import { Sandbox } from "../src/paths.js";
import { importTarget } from "../src/scan.js";
import { connect, HERE, tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

/** A throwaway Git repository. A value starting with "->" is a symlink. */
function repo(files: Record<string, string>): string {
  const t = tempDir("asitis-lab-");
  temps.push(t.cleanup);
  const root = path.join(t.dir, "repo");
  mkdirSync(path.join(root, ".git"), { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    if (body.startsWith("->")) symlinkSync(body.slice(2), abs);
    else writeFileSync(abs, body);
  }
  return root;
}
async function json<T>(cwd: string, args: string[]): Promise<T> {
  let out = "";
  const io: CliIO = { out: (s) => void (out += s), err: () => undefined, cwd, nodeVersion: process.versions.node, debug: false };
  await run([...args, "--format", "json"], io);
  return JSON.parse(out) as T;
}
interface Step { path: string; kind: string; trigger: string; when: string; tokens: number; counted: boolean; note?: string; via?: string[]; scope: string }
interface Loads { steps: Step[]; skipped: Array<{ path: string; reason: string }>; warnings: string[] }
interface Row { answer: string; detail: string }
interface Finding { ruleId: string; path: string; line: number; message: string }
const loads = async (cwd: string, tool = "claude-code", from = ""): Promise<Loads> => (await json<{ tools: Loads[] }>(cwd, ["loads", ...(from ? [from] : []), "--tool", tool])).tools[0]!;
const why = async (cwd: string, f: string, ...a: string[]): Promise<Row> => (await json<{ agents: Row[] }>(cwd, ["why", f, "--tool", "claude-code", ...a])).agents[0]!;
const broken = async (cwd: string): Promise<Finding[]> => (await json<{ findings: Finding[] }>(cwd, ["lint"])).findings.filter((f) => f.ruleId === "broken-import");
const atLaunch = (p: Loads): string[] => p.steps.filter((s) => s.trigger === "launch" && s.kind !== "listing").map((s) => s.path);
const stepsOf = (p: Loads, f: string): string[] => p.steps.filter((s) => s.path === f).map((s) => `${s.trigger}${s.scope ? ` ${s.scope}` : ""}`);
const paths = (p: string, body = "text\n"): string => `---\npaths: "${p}"\n---\n${body}`;
const NOT = "asitis doesn't open it, so it isn't counted";

async function docs(texts: readonly string[]): Promise<Doc[]> {
  const cwd = repo(Object.fromEntries(texts.map((t, i) => [`${i}/CLAUDE.md`, t])));
  const sandbox = await Sandbox.create([cwd]);
  const out: Doc[] = [];
  for (const i of texts.keys()) {
    const f = await sandbox.open(path.join(cwd, `${i}/CLAUDE.md`));
    out.push(analyse(f, sandbox.displayFile(f)));
  }
  return out;
}

describe("1. size of files that load later", () => {
  const big = (n: number): string => `# Big\n${"x".repeat(99)}\n`.repeat(Math.ceil(n / 106)).slice(0, n);
  test("a subfolder AGENTS.md arrives whole up to about 99,800 characters", async () => {
    const ok = await loads(repo({ "sub/AGENTS.md": big(90_000) }));
    expect(ok.warnings.filter((w) => w.includes("characters"))).toEqual([]);
    const over = await loads(repo({ "sub/AGENTS.md": big(100_500) }));
    expect(over.warnings.find((w) => w.startsWith("sub/AGENTS.md is 100,500 characters"))).toContain("2 KB preview");
  });
  test("so does what it imports", async () => {
    const p = await loads(repo({ "sub/AGENTS.md": "@b.md\n", "sub/b.md": big(60_000) }));
    expect(p.warnings.filter((w) => w.includes("characters"))).toEqual([]);
  });
  test.each([["a subfolder CLAUDE.md", "sub/CLAUDE.md", ""], ["a rule with paths", ".claude/rules/r.md", "---\npaths: src\n---\n"], ["a subfolder rule", "sub/.claude/rules/r.md", ""]])("%s is cut by model", async (_n, f, head) => {
    const w = (await loads(repo({ [f]: head + big(41_000) }))).warnings.find((x) => x.startsWith(`${f} is `));
    expect(w).toContain("at 40,000 or 150,000 characters, depending on the model");
    expect(w).not.toContain("canary");
    expect((await loads(repo({ [f]: head + big(39_000) }))).warnings.filter((x) => x.includes("characters"))).toEqual([]);
  });
  test("files at launch aren't cut", async () => {
    expect((await loads(repo({ "CLAUDE.md": big(200_000), "AGENTS.md": "x\n" }))).warnings.filter((w) => w.includes("depending on the model"))).toEqual([]);
  });
});

describe("2. launch order", () => {
  test("folder by folder, rules before CLAUDE.local.md", async () => {
    const cwd = repo({ "CLAUDE.md": "a\n", ".claude/CLAUDE.md": "b\n", ".claude/rules/r.md": "@../../sub/d.md\n", "sub/d.md": "d\n", "CLAUDE.local.md": "c\n", "sub/CLAUDE.md": "e\n", "sub/.claude/rules/s.md": "f\n", "sub/x.ts": "" });
    expect(atLaunch(await loads(cwd, "claude-code", "sub"))).toEqual(["CLAUDE.md", ".claude/CLAUDE.md", ".claude/rules/r.md", "sub/d.md", "CLAUDE.local.md", "sub/CLAUDE.md", "sub/.claude/rules/s.md"]);
  });
  test("rules before AGENTS.md", async () => {
    const cwd = repo({ "AGENTS.md": "a\n", ".claude/rules/r.md": "r\n", "sub/AGENTS.md": "b\n", "sub/.claude/AGENTS.md": "c\n", "sub/.claude/rules/s.md": "s\n" });
    expect(atLaunch(await loads(cwd, "claude-code", "sub"))).toEqual([".claude/rules/r.md", "AGENTS.md", "sub/.claude/rules/s.md", "sub/AGENTS.md", "sub/.claude/AGENTS.md"]);
  });
});

describe("3. links to files that aren't .md", () => {
  test.each([["CLAUDE.md", "launch"], ["sub/CLAUDE.md", "on-read"], ["sub/AGENTS.md", "on-read"], [".claude/rules/r.md", "launch"], ["sub/.claude/rules/r.md", "on-read"]])("%s linked to a .txt is listed and not counted", async (f, trigger) => {
    const up = "../".repeat(f.split("/").length - 1);
    const p = await loads(repo({ [f]: `->${up}n.txt`, "n.txt": "@secret-name.md\n", "secret-name.md": "x\n" }));
    const s = p.steps.filter((x) => x.path === f);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ trigger, counted: false, tokens: 0 });
    expect(s[0]!.note).toContain(NOT);
    expect(JSON.stringify(p)).not.toContain("secret-name");
  });
  test("a rule linked to .mdc never loads, and a CLAUDE.md linked to one does", async () => {
    const p = await loads(repo({ ".claude/rules/r.md": "->../../x.mdc", "x.mdc": "text\n", "sub/CLAUDE.md": "->../y.mdc", "y.mdc": "text\n" }));
    expect(p.steps.filter((s) => s.path.startsWith(".claude/rules/r.md"))).toEqual([]);
    expect(p.skipped.find((s) => s.path.startsWith(".claude/rules/r.md"))!.reason).toContain("goes by that name for a rule");
    expect(p.steps.filter((s) => s.path.startsWith("sub/CLAUDE.md"))).toHaveLength(1);
  });
  test("a target outside the project is never opened, and nothing says where it is", async () => {
    const cwd = repo({ "sub/CLAUDE.md": "->../../outside.md", ".claude/rules/r.md": "->../../../outside.md" });
    writeFileSync(path.join(cwd, "../outside.md"), "@inner-canary.md\nouter-canary\n");
    const p = await loads(cwd);
    expect(p.steps.find((s) => s.path === "sub/CLAUDE.md")!.note).toContain("a file outside the project folder");
    expect(p.skipped.find((s) => s.path === ".claude/rules/r.md")!.reason).toContain("skips a rule that's a link");
    expect(JSON.stringify([p, await why(cwd, ".claude/rules/r.md").catch(() => null)])).not.toMatch(/inner-canary|outer-canary|outside\.md/);
  });
  test("why knows about a rule linked to a .txt", async () => {
    expect(await why(repo({ ".claude/rules/r.md": "->../../n.txt", "n.txt": "x\n" }), ".claude/rules/r.md")).toMatchObject({ answer: "yes" });
  });
});

describe("4. which @ is an import", () => {
  const data = JSON.parse(readFileSync(path.join(HERE, "data/claude-imports-2.1.357.json"), "utf8")) as { files: string[]; rows: Array<[string, string[]]> };
  test("every form run with 2.1.357", async () => {
    const ds = await docs(data.rows.map(([t]) => `First.\n\n${t}\n`));
    const wrong: unknown[] = [];
    for (const [i, [text, want]] of data.rows.entries()) {
      const got = new Set<string>();
      for (const im of importsOf(ds[i]!)) {
        const p = path.posix.normalize(importTarget(im, "claude") ?? "").replace(/\/$/, "");
        const f = data.files.find((x) => x.toLowerCase() === p.toLowerCase());
        if (f) got.add(f);
      }
      if ([...got].sort().join() !== [...want].sort().join()) wrong.push({ text, want, got: [...got] });
    }
    expect(wrong).toEqual([]);
  });
  test("the same with CRLF line ends", async () => {
    const [a, b] = await docs(["a\n\n**@x.md**\n- b\n<b>\n@y.md\n\n    @z.md\n", "a\r\n\r\n**@x.md**\r\n- b\r\n<b>\r\n@y.md\r\n\r\n    @z.md\r\n"]);
    expect(importsOf(b!).map((i) => [i.line, i.raw])).toEqual(importsOf(a!).map((i) => [i.line, i.raw]));
    expect(importsOf(a!).map((i) => i.raw)).toEqual(["x.md"]);
  });
  test("loads and why agree on bold, a link and an indented line", async () => {
    const cwd = repo({ "CLAUDE.md": "**@a.md** and [@b.md](b.md)\n\n    @c.md\n", "a.md": "a\n", "b.md": "b\n", "c.md": "c\n" });
    expect(atLaunch(await loads(cwd))).toEqual(["CLAUDE.md", "a.md", "b.md"]);
    // A plain file nothing imports has no row at all.
    expect(await Promise.all(["a.md", "b.md", "c.md"].map(async (f) => (await why(cwd, f))?.answer))).toEqual(["yes", "yes", undefined]);
  });
  test("lint doesn't take people and packages for files", async () => {
    const cwd = repo({ "CLAUDE.md": "Ask [@jane](https://github.com/jane), **@sam** or \"@acme/web.config\".\n\n(`x`@team/thing.js)\n" });
    expect(await broken(cwd)).toEqual([]);
  });
  test("lint on punctuation: .md loads, .json doesn't, and brackets that belong to the name do", async () => {
    const cwd = repo({ "CLAUDE.md": "See @a.md!?\n\nand @d.json: here\n\nand @app/(x)\n\n(@a.md)\n", "a.md": "a\n", "d.json": "{}\n", "app/(x)": "x\n" });
    const f = await broken(cwd);
    expect(f.map((x) => x.line)).toEqual([3, 7]);
    expect(f[0]!.message).toContain('with the ":" on the end');
    expect(f[1]!.message).toContain("checked in Claude Code 2.1.357");
  });
  test("lint says why an import under a tag in a list doesn't load, and nothing about one after a comment", async () => {
    const f = await broken(repo({ "CLAUDE.md": "- a\n<b>\n@x.md\n\n<!-- c --> @x.md\n", "x.md": "x\n" }));
    expect(f.map((x) => x.line)).toEqual([3]);
    expect(f[0]!.message).toContain("on line 2 starts one");
  });
  test("Gemini CLI and Copilot are read as before", async () => {
    const files = { "GEMINI.md": "**@a.md**\n@b.md.\n@c.md\n", "AGENTS.md": "**@a.md**\n\n@b.md\n", "a.md": "a\n", "b.md": "b\n", "c.md": "c\n" };
    const cwd = repo(files);
    expect((await loads(cwd, "gemini-cli")).steps.filter((s) => s.kind === "import").map((s) => s.path)).toEqual(["c.md"]);
    expect((await loads(cwd, "copilot")).steps.filter((s) => s.path === "a.md")).toEqual([]);
  });
});

describe("5. files with paths that something imports", () => {
  test("from a rule, it waits for its own match, and its imports don't", async () => {
    const cwd = repo({ ".claude/rules/a.md": "@../../b.md\n", "b.md": paths("src/**", "@c.md\n"), "c.md": "c\n", "src/x.ts": "" });
    const p = await loads(cwd);
    expect(atLaunch(p)).toEqual([".claude/rules/a.md", "c.md"]);
    expect(stepsOf(p, "b.md")).toEqual(["on-match"]);
    expect(await why(cwd, "b.md")).toMatchObject({ answer: "later" });
    expect((await why(cwd, "b.md")).detail).toContain("imported by .claude/rules/a.md");
  });
  test("its patterns count from the folder the rule is for", async () => {
    const p = await loads(repo({ "s/.claude/rules/a.md": "@../../../b.md\n", "b.md": paths("/x.ts"), "s/x.ts": "", "x.ts": "" }));
    expect(p.steps.find((s) => s.path === "b.md")).toMatchObject({ trigger: "on-match", scope: "s", matches: 1 });
  });
  test("CLAUDE.md brings a rule with paths in at launch, CLAUDE.local.md doesn't", async () => {
    const rule = { ".claude/rules/p.md": paths("src/**"), "src/x.ts": "" };
    expect(atLaunch(await loads(repo({ ...rule, "CLAUDE.md": "@.claude/rules/p.md\n" })))).toContain(".claude/rules/p.md");
    const local = await loads(repo({ ...rule, "CLAUDE.local.md": "@.claude/rules/p.md\n" }));
    expect(atLaunch(local)).toEqual(["CLAUDE.local.md"]);
    expect(stepsOf(local, ".claude/rules/p.md")).toEqual(["on-match"]);
    // Not a rule, so nothing has dealt with it before.
    expect(atLaunch(await loads(repo({ "CLAUDE.local.md": "@docs/p.md\n", "docs/p.md": paths("src/**") })))).toEqual(["CLAUDE.local.md", "docs/p.md"]);
  });
  test("AGENTS.md brings one in too", async () => {
    expect(atLaunch(await loads(repo({ "AGENTS.md": "@.claude/rules/p.md\n", ".claude/rules/p.md": paths("src/**") })))).toEqual(["AGENTS.md", ".claude/rules/p.md"]);
  });
  test("lint: an AGENTS.md with paths that a rule imports isn't there from the start", async () => {
    const at = async (agents: string): Promise<number> => (await json<{ findings: Finding[] }>(repo({ "CLAUDE.md": "a\n", "AGENTS.md": agents, ".claude/rules/a.md": "@../../AGENTS.md\n" }), ["lint"])).findings.filter((f) => f.ruleId === "agents-md-shadowed").length;
    expect([await at("Use pnpm for every install, never npm.\n"), await at(paths("src/**", "Use pnpm for every install, never npm.\n"))]).toEqual([0, 1]);
  });
});

describe("6. more than one way in", () => {
  test("a rule with paths that a subfolder CLAUDE.md imports", async () => {
    const cwd = repo({ ".claude/rules/p.md": paths("src/**"), "src/x.ts": "", "docs/CLAUDE.md": "@../.claude/rules/p.md\n", "docs/y.md": "" });
    const p = await loads(cwd);
    expect(stepsOf(p, ".claude/rules/p.md").sort()).toEqual(["on-match", "on-read docs"]);
    const w = await why(cwd, ".claude/rules/p.md");
    expect(w.answer).toBe("later");
    expect(w.detail).toMatch(/matching "?src\/\*\*"?[^\n]*, or when Claude reads or edits a file in docs, imported by docs\/CLAUDE\.md/);
  });
  test("two folders that import one guide, counted once", async () => {
    const guide = "word ".repeat(400);
    const both = { "CLAUDE.md": "x\n", "a/CLAUDE.md": "@../g.md\n", "b/CLAUDE.md": "@../g.md\n", "g.md": guide };
    const p = await loads(repo(both));
    expect(stepsOf(p, "g.md")).toEqual(["on-read a", "on-read b"]);
    const total = async (f: Record<string, string>): Promise<number> => (await json<{ tools: Array<{ totals: { laterTokens: number } }> }>(repo(f), ["loads", "--tool", "claude-code"])).tools[0]!.totals.laterTokens;
    const { "b/CLAUDE.md": _, ...one } = both;
    expect((await total(both)) - (await total(one))).toBeLessThan(50);
  });
  test("a launch rule that a subfolder rule imports is a launch rule", async () => {
    const p = await loads(repo({ "a/.claude/rules/s.md": "@../../../z/r.md\n", ".claude/rules/r.md": "->../../z/r.md", "z/r.md": "r\n" }));
    expect(p.steps.filter((s) => /r\.md/.test(s.path)).map((s) => s.trigger)).toEqual(["launch"]);
  });
  test("a folder that loads on read follows a launch file again when it held something back", async () => {
    const p = await loads(repo({ ".claude/rules/r.md": "@../../app/CLAUDE.md\n", "app/CLAUDE.md": "@p.md\n", "app/p.md": paths("nothing/**") }));
    expect(stepsOf(p, "app/CLAUDE.md")).toEqual(["launch"]);
    expect(stepsOf(p, "app/p.md")).toContain("on-read app");
  });
  test("the budget is what loads at launch, and the same from the CLI and MCP", async () => {
    const cwd = repo({ "CLAUDE.md": "**@a.md**\n", "a.md": "a a a\n", ".claude/rules/x.md": "@../../b.md\n", "b.md": paths("src/**"), "sub/CLAUDE.md": "@../a.md\n" });
    const b = (await json<{ tools: Array<{ tool: string; tokens: number }> }>(cwd, ["budget"])).tools.find((t) => t.tool === "claude-code")!;
    const l = (await json<{ tools: Array<{ totals: { launchTokens: number } }> }>(cwd, ["loads", "--tool", "claude-code"])).tools[0]!;
    expect(b.tokens).toBe(l.totals.launchTokens);
    const c = await connect([cwd]);
    const mcp = (await c.call("load_plan", { tool: "claude-code" })).structured as unknown as { tools: Loads[] };
    await c.close();
    expect(mcp.tools[0]!.steps.map((s) => [s.path, s.trigger])).toEqual((await loads(cwd)).steps.map((s) => [s.path, s.trigger]));
  });
});

describe("7. the version a claim is for", () => {
  test("punctuation after an import needs 2.1.339", async () => {
    const cwd = repo({ "CLAUDE.md": "Read @a.md. Then @b.md\n", "a.md": "a\n", "b.md": "b\n" });
    const p = await loads(cwd);
    expect(p.steps.find((s) => s.path === "a.md")!.note).toBe('imported; needs Claude Code 2.1.339 or later, for the "." after the path');
    expect(p.steps.find((s) => s.path === "b.md")!.note).toBe("imported");
    expect((await why(cwd, "a.md")).detail).toContain("needs Claude Code 2.1.339 or later");
  });
});

describe("an unquoted ! in paths", () => {
  const list = (...xs: string[]): string => `---\npaths:\n${xs.map((x) => `  - ${x}\n`).join("")}---\nx\n`;
  test.each<[string, string, string[]]>([
    ["a word is a tag, and the entry is gone", list("!z", "a"), ["a"]],
    ["with a glob in it as well", list("!z/**", "a"), ["a"]],
    ["on its own the rule holds nothing back", list("!z"), []],
    ["!* breaks the list", list("!*.ts", "a"), []],
    ["so does !.", list("!./z # c", "a"), []],
    ["quoted it's a pattern", list("'!z'", "a"), ["!z", "a"]],
    ["on the paths line it's tried again in quotes", "---\npaths: !./z, a\n---\nx\n", ["!./z", "a"]],
    ["in block text it's text", "---\npaths: >-\n  !./z,\n  a\n---\nx\n", ["!./z", "a"]],
    ["a tag ends at a bracket, and what's left has to be YAML", list("!x.{ts}/x.ts/", "a"), []],
    ["which this is", list("!x.{ts}", "a"), ["a"]],
    ["in brackets", "---\npaths: [!z/*, a]\n---\nx\n", ["a"]],
  ])("%s", async (_n, text, want) => {
    expect(rulePatterns((await docs([text]))[0]!)).toEqual(want);
  });
});

describe("smaller ones", () => {
  test("text further left goes on with a list item only when there's no blank line in it", async () => {
    const [a, b] = await docs(["1. a\n\n   b\nc\n<b>\n@x.md\n</b>\n", "- a\n<b>\n@x.md\n</b>\n"]);
    expect([importsOf(a!).length, importsOf(b!).length]).toEqual([1, 0]);
  });
  test("a rule named CLAUDE.md that's a link to another name doesn't switch AGENTS.md off", async () => {
    expect(atLaunch(await loads(repo({ "AGENTS.md": "a\n", ".claude/rules/CLAUDE.md": "->../../x.md", "x.md": "x\n" })))).toContain("AGENTS.md");
    expect(atLaunch(await loads(repo({ "AGENTS.md": "a\n", ".claude/rules/ln": "->../../d", "d/CLAUDE.md": "x\n" })))).toContain("AGENTS.md");
    expect(atLaunch(await loads(repo({ "AGENTS.md": "a\n", ".claude/rules/CLAUDE.md": "x\n" })))).not.toContain("AGENTS.md");
  });
  test("a nearer skill that turns itself off for the model doesn't hide the one above", async () => {
    const skill = (more: string): string => `---\nname: s\ndescription: Does a thing.\n${more}---\nBody\n`;
    const at = async (more: string): Promise<string> => (await why(repo({ ".claude/skills/s/SKILL.md": skill(""), "a/.claude/skills/s/SKILL.md": skill(more) }), ".claude/skills/s/SKILL.md", "--from", "a")).answer;
    expect([await at(""), await at("disable-model-invocation: true\n")]).toEqual(["no", "yes"]);
  });
});

describe("odd input", () => {
  test("files that import each other end, in every kind of file", async () => {
    const p = await loads(repo({ "CLAUDE.md": "@.claude/rules/a.md\n", ".claude/rules/a.md": paths("src", "@b.md\n"), ".claude/rules/b.md": "@a.md @../../CLAUDE.md @../../s/CLAUDE.md\n", "s/CLAUDE.md": "@../.claude/rules/a.md @CLAUDE.md\n", "s/.claude/rules/c.md": paths("x", "@c.md @../../CLAUDE.md\n") }));
    expect(p.steps.length).toBeLessThan(12);
  });
  test("a rules folder linked into itself, and one with a .claude of its own", async () => {
    // lib first: Windows makes a link to a folder only when the folder is already there.
    const p = await loads(repo({ "lib/.claude/rules/q.md": "q\n", "lib/x.ts": "", ".claude/rules/loop": "->..", ".claude/rules/r.md": "r\n", ".claude/rules/in": "->../../lib" }));
    expect(p.steps.filter((s) => s.trigger === "launch").map((s) => s.path.replace(/ \(symlink.*/, "")).sort()).toEqual([".claude/rules/in/.claude/rules/q.md", ".claude/rules/r.md"]);
  });
  test("frontmatter made to be awkward gives an answer", async () => {
    for (const fm of ["paths: " + "!".repeat(5000), "paths:\n" + "  - !z\n".repeat(5000), "paths: &a [*a]", "paths: [" + "![".repeat(3000), "!z: a", "paths: !<" + "a".repeat(9000)]) {
      const p = await loads(repo({ ".claude/rules/r.md": `---\n${fm}\n---\n@a.md\n`, ".claude/rules/a.md": "a\n" }));
      expect(p.steps.length + p.skipped.length).toBeGreaterThan(0);
    }
  });
});
