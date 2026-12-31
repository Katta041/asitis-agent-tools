// Leftovers from 0.5.0: files Claude Code imports and asitis doesn't open, advice that would lose a file's
// text, and globs without a slash. Claude Code behaviour from 30 sessions with 2.1.357 on 30 December 2026.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { RULES } from "../src/rules/registry.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

/** A throwaway Git repository. A value starting with "->" is a symlink. */
function repo(files: Record<string, string>): string {
  const t = tempDir("asitis-unread-");
  temps.push(t.cleanup);
  mkdirSync(path.join(t.dir, ".git"));
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(t.dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    if (body.startsWith("->")) symlinkSync(body.slice(2), abs);
    else writeFileSync(abs, body);
  }
  return t.dir;
}
async function json<T>(cwd: string, args: string[]): Promise<T> {
  let out = "";
  const io: CliIO = { out: (s) => void (out += s), err: () => undefined, cwd, nodeVersion: process.versions.node, debug: false };
  await run([...args, "--format", "json"], io);
  return JSON.parse(out) as T;
}
interface Why { agents: Array<{ tool: string; answer: string; detail: string }>; headline: string | null; fix: string | null }
interface Loads { tools: Array<{ skipped: Array<{ path: string; reason: string }>; warnings: string[] }> }
interface Finding { ruleId: string; severity: string; path: string; message: string }
const why = (cwd: string, f: string, ...a: string[]): Promise<Why> => json(cwd, ["why", f, "--tool", "claude-code", ...a]);
const loads = async (cwd: string): Promise<Loads["tools"][number]> => (await json<Loads>(cwd, ["loads", "--tool", "claude-code"])).tools[0]!;
const lint = async (cwd: string, rule: string): Promise<Finding[]> => (await json<{ findings: Finding[] }>(cwd, ["lint"])).findings.filter((f) => f.ruleId === rule);

const AG = "# Agents\n\nUse pnpm for every install, never npm.\n";
const PLAIN = { "AGENTS.md": AG, "docs/a.md": "A.\n" };

describe("a CLAUDE.md that imports a file asitis doesn't open", () => {
  const cases: Array<[string, string, Record<string, string>]> = [
    [".rules", ".rules", { "CLAUDE.md": "# C\n@.rules\n", ".rules": "@AGENTS.md\n" }],
    ["r.txt", "r.txt", { "CLAUDE.md": "# C\n@r.txt\n", "r.txt": "@AGENTS.md\n" }],
    ["a .md link to .rules", ".rules", { "CLAUDE.md": "# C\n@s.md\n", "s.md": "->.rules", ".rules": "@AGENTS.md\n" }],
    ["one hop further", "conf/b.json", { "CLAUDE.md": "# C\n@m.md\n", "m.md": "@conf/b.json\n", "conf/b.json": "{}\n" }],
  ];
  test.each(cases)("%s: why, loads and lint all name it", async (_name, file, files) => {
    const cwd = repo({ ...PLAIN, ...files });
    const w = await why(cwd, "AGENTS.md");
    expect(w.agents[0]).toMatchObject({ answer: "depends" });
    expect(w.agents[0]!.detail).toContain(`only if ${file} imports it. `);
    expect(w.agents[0]!.detail).toContain("asitis doesn't open it");
    expect(w.fix).toContain("add the line @AGENTS.md to CLAUDE.md");
    expect((await why(cwd, "docs/a.md")).headline).toContain(`nothing asitis read imports it. ${file} could: `);
    const p = await loads(cwd);
    expect(p.skipped.find((s) => s.path === "AGENTS.md")!.reason).toContain(`${file} could import it: `);
    expect(p.warnings[0]).toContain(`ignores AGENTS.md here, unless ${file} imports it: `);
    expect(p.warnings.at(-1)).toMatch(/Claude Code follows the imports in it too/);
    const f = await lint(cwd, "agents-md-shadowed");
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "warning" });
    expect(f[0]!.message.startsWith(`Unless ${file} imports it (`)).toBe(true);
  });

  test("the answer is the same whatever is in the file, so it can't be read out of it", async () => {
    const at = async (text: string): Promise<unknown> => {
      const cwd = repo({ ...PLAIN, "CLAUDE.md": "@.env\n", ".env": text });
      return [await why(cwd, "AGENTS.md"), (await loads(cwd)).warnings, await lint(cwd, "agents-md-shadowed")];
    };
    expect(await at("@AGENTS.md\n")).toEqual(await at("TOKEN=abcde\n"));
  });

  test.each<[string, Record<string, string>]>([
    ["at the last hop", { "CLAUDE.md": "@1.md\n", "1.md": "@2.md\n", "2.md": "@3.md\n", "3.md": "@r.txt\n", "r.txt": "@AGENTS.md\n" }],
    ["a kind Claude Code doesn't load", { "CLAUDE.md": "@a.png\n\n@b.env.local\n\n@c.tpl\n\n@d.rules\n", "a.png": "x", "b.env.local": "x", "c.tpl": "x", "d.rules": "x" }],
    ["in code or parentheses", { "CLAUDE.md": "`@r.txt` and (@r.txt)\n\n```\n@r.txt\n```\n", "r.txt": "x\n" }],
    ["not there", { "CLAUDE.md": "@r.txt\n" }],
    ["outside the project", { "CLAUDE.md": "@../r.txt\n" }],
    ["only markdown", { "CLAUDE.md": "@docs/b.md\n", "docs/b.md": "B.\n" }],
  ])("%s: still a plain No", async (_name, files) => {
    const cwd = repo({ ...PLAIN, ...files });
    expect((await why(cwd, "AGENTS.md")).agents[0]!.answer).toBe("no");
    expect((await why(cwd, "docs/a.md")).headline).toMatch(/nothing they load imports it/);
    expect(JSON.stringify(await loads(cwd))).not.toMatch(/could import it|follows the imports/);
    expect((await lint(cwd, "agents-md-shadowed"))[0]!.message).toMatch(/^Claude Code skips/);
  });

  test("an AGENTS.md that's imported by name stays a Yes with no finding", async () => {
    const cwd = repo({ ...PLAIN, "CLAUDE.md": "@r.txt\n@AGENTS.md\n", "r.txt": "x\n" });
    expect((await why(cwd, "AGENTS.md")).agents[0]!.answer).toBe("yes");
    expect(await lint(cwd, "agents-md-shadowed")).toEqual([]);
  });

  test("through a rule, a subfolder's CLAUDE.md and from a subfolder", async () => {
    expect((await why(repo({ "docs/a.md": "A.\n", ".claude/rules/r.md": "@../../r.txt\n", "r.txt": "x\n" }), "docs/a.md")).headline).toContain("r.txt could: .claude/rules/r.md imports that file");
    const cwd = repo({ "CLAUDE.md": "# C\n", "pkg/CLAUDE.md": "@../r.txt\n", "pkg/AGENTS.md": AG, "r.txt": "x\n", "pkg/x.ts": "" });
    expect((await why(cwd, "pkg/AGENTS.md")).agents[0]).toMatchObject({ answer: "depends" });
    expect((await lint(cwd, "agents-md-shadowed"))[0]!.message).toMatch(/^Unless r\.txt imports it/);
    expect((await why(cwd, "pkg/AGENTS.md", "--from", "pkg")).agents[0]!.detail).toContain("imports it and you allow external imports");
  });

  test("a group of files gets it once, and more than three names are counted", async () => {
    const files: Record<string, string> = { "CLAUDE.md": "@a.txt\n\n@b.txt\n\n@c.txt\n\n@d.txt\n" };
    for (const n of "abcd") { files[`${n}.txt`] = "x\n"; files[`p${n}/AGENTS.md`] = `${AG}${n}\n`; }
    const f = await lint(repo(files), "agents-md-shadowed");
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/^Unless a\.txt, b\.txt or 2 more files import them \(CLAUDE\.md imports those, and asitis doesn't open them\), Claude Code never loads this AGENTS\.md and 3 more/);
  });

  test("a .mdc file can't come in by its own name", async () => {
    const cwd = repo({ "CLAUDE.md": "@r.txt\n", "r.txt": "@.cursor/rules/x.mdc\n", ".cursor/rules/x.mdc": "---\nalwaysApply: true\n---\nx\n" });
    expect((await why(cwd, ".cursor/rules/x.mdc")).agents[0]!.answer).toBe("no");
  });
});

describe("no symlink advice for two files that differ", () => {
  const shared = Array.from({ length: 30 }, (_, i) => `- Run \`make check-${i}\` before every commit.`).join("\n");
  test.each([["CLAUDE.md", "@AGENTS.md"], [".claude/CLAUDE.md", "@../AGENTS.md"]])("near-copy in %s", async (at, line) => {
    const f = await lint(repo({ "AGENTS.md": `${shared}\n- Use the alpha tool for builds.\n`, [at]: `${shared}\n- Use the beta tool for builds.\n` }), "instruction-drift");
    expect(f).toHaveLength(2);
    for (const x of f) {
      expect(x.message).not.toMatch(/symlink/);
      expect(x.message).toContain(`copy what's missing into AGENTS.md, then replace ${at} with the line ${line} (`);
    }
  });
  test("the rule's own text says when a symlink is safe", () => {
    expect(RULES.get("agents-md-shadowed")!.why).toMatch(/Only make one a symlink to the other when both say the same thing/);
  });
});

test("zed's layout: no note on the AGENTS.md that is CLAUDE.md's file, one on docs/AGENTS.md, which is another file", async () => {
  const cwd = repo({ ".rules": "x\n", "CLAUDE.md": "->.rules", "AGENTS.md": "->.rules", "GEMINI.md": "->.rules", "docs/AGENTS.md": AG });
  expect((await lint(cwd, "agents-md-shadowed")).map((f) => f.path)).toEqual(["docs/AGENTS.md"]);
});

describe("Cursor and Copilot patterns without a slash", () => {
  const files = (g: string): Record<string, string> => ({ ".cursor/rules/a.mdc": `---\nglobs: "${g}"\n---\nx\n`, ".github/instructions/a.instructions.md": `---\napplyTo: "${g}"\n---\nx\n`, "src/a.py": "", "src/b.py": "" });
  test.each(["*.py", "a.py", "*.{py,pyi}", "*.py,lib/**"])("%s fits files below the root only: a note from lint, as why and loads count it for Cursor and for Copilot's docs", async (g) => {
    const cwd = repo(files(g));
    const f = await lint(cwd, "path-rule-matches-nothing");
    expect(f.map((x) => [x.path, x.severity])).toEqual([[".cursor/rules/a.mdc", "note"], [".github/instructions/a.instructions.md", "note"]]);
    expect(f[0]!.message).toMatch(/where Cursor's docs say it looks.*Write '\*\*\/[^/']+' if/);
    // Copilot CLI 1.0.129 was run and matches the name at any depth. The docs' tables, which is all there is for VS Code, say root only.
    expect(f[1]!.message).toMatch(/Copilot CLI 1\.0\.129 applies applyTo .* at any depth \(tested\).*GitHub's and VS Code's docs say a pattern without a slash is for the root folder only.*Write '\*\*\/[^/']+' if/);
    expect((await json<Why>(cwd, ["why", ".cursor/rules/a.mdc", "--tool", "cursor"])).agents[0]!.answer).toBe("not-now");
    const copilot = (await json<Why>(cwd, ["why", ".github/instructions/a.instructions.md", "--tool", "copilot"])).agents[0]! as unknown as { answer: string; otherSurfaces: Array<{ answer: string }> };
    expect(copilot.answer).toBe("later");
    expect(copilot.otherSurfaces[0]!.answer).toBe("not-now");
  });
  test("nothing for one that fits at the root, at any depth, or nowhere", async () => {
    for (const [g, more] of [["*.py", { "x.py": "" }], ["**/*.py", {}], ["*.go", {}], ["**", {}]] as Array<[string, Record<string, string>]>) {
      expect(await lint(repo({ ...files(g), ...more }), "path-rule-matches-nothing"), g).toEqual([]);
    }
  });
  test("Claude Code's paths keep matching a bare name at any depth", async () => {
    expect(await lint(repo({ ".claude/rules/a.md": "---\npaths: \"*.py\"\n---\nx\n", "src/a.py": "" }), "path-rule-matches-nothing")).toEqual([]);
  });
});

test("missing-applyTo doesn't state what the older Local harness does as if it were all of VS Code", async () => {
  const f = await lint(repo({ ".github/instructions/a.instructions.md": "x\n" }), "missing-applyTo");
  expect(f).toHaveLength(1);
  expect(f[0]!.message).toMatch(/Copilot CLI 1\.0\.129 sends the whole file in every session \(tested\), while VS Code's docs say there is no default pattern/);
  expect(f[0]!.message).not.toMatch(/attach/);
});

describe("an AGENTS.md that a rule imports isn't skipped", () => {
  const rule = (to: string, paths = ""): string => `${paths ? `---\npaths: "${paths}"\n---\n` : ""}@${to}\n\nRule text.\n`;
  test.each<[string, Record<string, string>, string]>([
    ["a rule without paths", { ".claude/rules/r.md": rule("../../AGENTS.md") }, "AGENTS.md"],
    ["a rule with paths", { ".claude/rules/r.md": rule("../../AGENTS.md", "src/**"), "src/x.ts": "" }, "AGENTS.md"],
    ["a rule with paths that match nothing", { ".claude/rules/r.md": rule("../../AGENTS.md", "./src/**") }, "AGENTS.md"],
    ["a rule in a subfolder of rules", { ".claude/rules/team/r.md": rule("../../../AGENTS.md") }, "AGENTS.md"],
    ["one more hop", { ".claude/rules/r.md": rule("../../m.md"), "m.md": "@AGENTS.md\n" }, "AGENTS.md"],
    ["a rule that links to it", { ".claude/rules/r.md": "->../../AGENTS.md" }, "AGENTS.md"],
    ["the root's rule for a subfolder", { ".claude/rules/r.md": rule("../../pkg/AGENTS.md"), "pkg/AGENTS.md": `${AG}pkg\n`, "AGENTS.md": "" }, "pkg/AGENTS.md"],
    ["a subfolder's own rule", { "pkg/.claude/rules/r.md": rule("../../AGENTS.md", "src/**"), "pkg/AGENTS.md": `${AG}pkg\n`, "AGENTS.md": "" }, "pkg/AGENTS.md"],
    ["with only a CLAUDE.local.md", { "CLAUDE.md": "", "CLAUDE.local.md": "Mine.\n", ".claude/rules/r.md": rule("../../AGENTS.md") }, "AGENTS.md"],
  ])("%s", async (_name, files, file) => {
    const cwd = repo({ "CLAUDE.md": "# C\n", "AGENTS.md": AG, ...files });
    expect((await why(cwd, file)).agents[0]!.answer).toMatch(/^(?:yes|later)$/);
    for (const args of [[], [file]]) {
      const all = (await json<{ findings: Finding[] }>(cwd, ["lint", ...args])).findings;
      expect(all.filter((f) => /agents-md-shadowed|claude-local-hides/.test(f.ruleId)), args.join()).toEqual([]);
    }
    // loads and budget said "ignores AGENTS.md here" above a list with AGENTS.md in it.
    const start = path.dirname(file) === "." ? [] : [path.dirname(file)];
    const { warnings, steps } = (await json<{ tools: Array<{ warnings: string[]; steps: Array<{ path: string }> }> }>(cwd, ["loads", ...start, "--tool", "claude-code"])).tools[0]!;
    expect(steps.map((s) => s.path).join()).toMatch(/AGENTS|r\.md/);
    expect(warnings.filter((w) => w.includes(`ignores ${file} here`) || w.includes(`skips ${file} here`))).toEqual([]);
  });
  test("loads keeps the warning when a rule in a subfolder imports it, which is only later", async () => {
    const cwd = repo({ "CLAUDE.md": "# C\n", "AGENTS.md": AG, "pkg/.claude/rules/r.md": rule("../../../AGENTS.md") });
    expect((await json<{ tools: Array<{ warnings: string[] }> }>(cwd, ["loads", "--tool", "claude-code"])).tools[0]!.warnings.join()).toContain("ignores AGENTS.md here");
  });
  test.each<[string, Record<string, string>]>([
    ["a rule that imports something else", { ".claude/rules/r.md": rule("../../docs/a.md"), "docs/a.md": "A.\n" }],
    ["an import in code", { ".claude/rules/r.md": "Write `@../../AGENTS.md` in it.\n" }],
    ["a file Claude Code doesn't take as a rule", { ".claude/rules/r.mdc": rule("../../AGENTS.md") }],
    ["a rule with paths and the same text", { ".claude/rules/r.md": `---\npaths: "src/**"\n---\n${AG}` }],
    ["a rule in a subfolder, which loads only for work there", { "pkg/.claude/rules/r.md": rule("../../../AGENTS.md") }],
  ])("%s: still a warning", async (_name, files) => {
    const cwd = repo({ "CLAUDE.md": "# C\n", "AGENTS.md": AG, ...files });
    for (const args of [[], ["AGENTS.md"]]) expect((await json<{ findings: Finding[] }>(cwd, ["lint", ...args])).findings.filter((f) => f.ruleId === "agents-md-shadowed" && f.path === "AGENTS.md"), args.join()).toHaveLength(1);
  });
  test("a rule that imports a file asitis doesn't open: unless", async () => {
    const f = await lint(repo({ "CLAUDE.md": "# C\n", "AGENTS.md": AG, ".claude/rules/r.md": rule("../../r.txt"), "r.txt": "x\n" }), "agents-md-shadowed");
    expect(f[0]!.message).toMatch(/^Unless r\.txt imports it \(\.claude\/rules\/r\.md imports that file/);
  });
});

describe("imports Claude Code doesn't load because of their name", () => {
  const plan = async (cwd: string, tool = "claude-code"): Promise<{ totals: { launchTokens: number; launchSteps: number }; steps: Array<{ path: string; kind: string; tokens: number; note?: string }> }> => (await json<{ tools: never[] }>(cwd, ["loads", "--tool", tool])).tools[0]!;
  const BIG = "word ".repeat(400);
  test.each(["x.mdc", "x.mdx", "x.markdown", "x.png", "x.rules"])("%s is listed as not loaded and not counted", async (name) => {
    const cwd = repo({ "CLAUDE.md": `# C\n\n@${name}\n`, [name]: BIG });
    const bare = repo({ "CLAUDE.md": `# C\n\n@${name}\n` });
    const p = await plan(cwd);
    expect(p.totals).toMatchObject({ launchSteps: 1, launchTokens: (await plan(bare)).totals.launchTokens });
    expect(p.steps.find((s) => s.path === `@${name}`)).toMatchObject({ kind: "missing", tokens: 0, note: expect.stringContaining(`name ends in ${path.extname(name)}`) });
    const w = await why(cwd, name);
    expect(w.agents[0]).toMatchObject({ answer: "no" });
    expect(w.agents[0]!.detail).toContain("CLAUDE.md imports it, but Claude Code doesn't load");
    expect(w.headline).toContain("CLAUDE.md names it");
    const b = await json<{ tools: Array<{ tool: string; tokens: number }> }>(cwd, ["budget"]);
    expect(b.tools.find((t) => t.tool === "claude-code")!.tokens).toBe(p.totals.launchTokens);
    // Nobody has checked this in Copilot, so its answer stays.
    expect((await plan(cwd, "copilot")).totals.launchTokens).toBeGreaterThan(400);
  });
  test("the name in the import decides: s.md, a link to x.mdc, loads, beside a direct import too", async () => {
    const cwd = repo({ "CLAUDE.md": "@x.mdc\n\n@s.md\n", "x.mdc": BIG, "s.md": "->x.mdc" });
    expect((await plan(cwd)).totals.launchTokens).toBeGreaterThan(400);
    expect((await why(cwd, "x.mdc")).agents[0]!.answer).toBe("yes");
  });
  test("what such a file imports doesn't load either", async () => {
    const cwd = repo({ "CLAUDE.md": "@x.mdc\n", "x.mdc": "@docs/a.md\n@docs/gone.md\n", "docs/a.md": "A.\n" });
    expect((await why(cwd, "docs/a.md")).headline).toMatch(/nothing they load imports it/);
    const f = await lint(cwd, "broken-import");
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/^"@x\.mdc" is not loaded: Claude Code doesn't load an import whose name ends in \.mdc/);
  });
  test("lint: one finding a line, none for a picture, a text file or a link named .md", async () => {
    const cwd = repo({ "CLAUDE.md": "@x.mdx.\n\n(@x.mdx)\n\n@a.png\n\n@s.md\n\n@gone.mdc\n", "x.mdx": "x\n", "a.png": "p", "s.md": "->x.mdx" });
    const all = (await json<{ findings: Array<Finding & { line: number }> }>(cwd, ["lint"])).findings.filter((f) => f.path === "CLAUDE.md");
    expect(all.map((f) => [f.line, f.ruleId])).toEqual([[1, "broken-import"], [3, "broken-import"], [9, "broken-import"]]);
    expect(all[1]!.message).toMatch(/right after "\("/);
    expect(all[2]!.message).toMatch(/does not exist/);
  });
  test("Gemini CLI's imports aren't touched", async () => {
    const cwd = repo({ "GEMINI.md": "@x.mdx\n", "x.mdx": BIG });
    expect((await plan(cwd, "gemini-cli")).totals.launchTokens).toBeGreaterThan(400);
    expect(await lint(cwd, "broken-import")).toEqual([]);
  });
});

// From the review of 0.5.1. Each case is one of its small repos.
describe("the name in the import counts in every place that follows imports", () => {
  const TEXT = "# Agents\nRun the tests before you push.\nKeep commits small and focused.\n";
  const rules = async (cwd: string, ...args: string[]): Promise<Array<Finding & { line: number; severity: string }>> => (await json<{ findings: Array<Finding & { line: number; severity: string }> }>(cwd, ["lint", ...args])).findings;
  const claude = async <T>(cwd: string, ...args: string[]): Promise<T> => (await json<{ tools: T[] }>(cwd, ["loads", "--tool", "claude-code", ...args])).tools[0]!;
  test.each<[string, Record<string, string>]>([
    ["a link named .mdc", { "CLAUDE.md": "# C\n@.cursor/rules/main.mdc\n", ".cursor/rules/main.mdc": "->../../AGENTS.md" }],
    ["a link named .tpl", { "CLAUDE.md": "# C\n@shared.tpl\n", "shared.tpl": "->AGENTS.md" }],
    ["a link named .mdx, one file further", { "CLAUDE.md": "# C\n@a.md\n", "a.md": "text\n@shared.mdx\n", "shared.mdx": "->AGENTS.md" }],
    ["brackets", { "CLAUDE.md": "# C\nSee (@AGENTS.md)\n" }],
  ])("lint warns about AGENTS.md behind %s, and why says No", async (_name, files) => {
    const cwd = repo({ "AGENTS.md": TEXT, ...files });
    expect((await why(cwd, "AGENTS.md")).agents[0]!.answer).toBe("no");
    for (const a of [[], ["AGENTS.md"]]) expect((await rules(cwd, ...a)).filter((f) => f.ruleId === "agents-md-shadowed"), a.join()).toHaveLength(1);
  });
  test("imports count from the folder a linked CLAUDE.md is really in", async () => {
    const cwd = repo({ "AGENTS.md": TEXT, "CLAUDE.md": "->conf/c.md", "conf/c.md": "# C\n@../AGENTS.md\n" });
    expect((await why(cwd, "AGENTS.md")).agents[0]!.answer).toBe("yes");
    expect((await rules(cwd)).filter((f) => f.ruleId === "agents-md-shadowed")).toEqual([]);
  });
  test("notes.txt, a link to notes.md, is read and followed", async () => {
    const cwd = repo({ "AGENTS.md": TEXT, "CLAUDE.md": "# C\n@notes.txt\n", "notes.txt": "->notes.md", "notes.md": "@AGENTS.md\n" });
    expect((await why(cwd, "AGENTS.md")).agents[0]!.answer).toBe("yes");
    expect((await rules(cwd)).filter((f) => f.ruleId === "agents-md-shadowed")).toEqual([]);
  });
  test("bold around a name that doesn't load is a no", async () => {
    const cwd = repo({ "CLAUDE.md": "# C\n\n**@x.mdc** has the rules.\n", "x.mdc": "Text.\n" });
    const w = await why(cwd, "x.mdc");
    expect(w.headline).toContain("CLAUDE.md names it");
    expect(w.agents[0]).toMatchObject({ answer: "no" });
    expect(w.agents[0]!.detail).toContain("whose name ends in .mdc");
  });
  test("duplicate lines: a rule that CLAUDE.md names as .mdc isn't loaded with it", async () => {
    const line = "- Always run the full test suite before you push a branch to origin.\n";
    const files = { "CLAUDE.md": `# C\n${line}@n/x.mdc\n`, "n/x.mdc": `# X\n${line}` };
    expect((await rules(repo(files), "CLAUDE.md", "n/x.mdc")).filter((f) => f.ruleId === "duplicate-across-files")).toEqual([]);
    const md = { "CLAUDE.md": `# C\n${line}@n/x.md\n`, "n/x.md": `# X\n${line}` };
    expect((await rules(repo(md), "CLAUDE.md", "n/x.md")).filter((f) => f.ruleId === "duplicate-across-files")).toHaveLength(1);
  });
  test("an HTML block: x.mdc gets the reason that holds outside it too, a picture gets none", async () => {
    const all = await rules(repo({ "CLAUDE.md": "# C\n\n<div>\n@x.mdc\n@docs/a.png\n@docs/a.md\n</div>\n", "x.mdc": "x\n", "docs/a.png": "p", "docs/a.md": "a\n" }));
    const b = all.filter((f) => f.ruleId === "broken-import");
    expect(b.map((f) => f.line)).toEqual([4, 6]);
    expect(b[0]!.message).toContain("name ends in .mdc");
    expect(b[1]!.message).toContain("HTML block");
  });

  test.each([["@src", "Helpers are in @src\n"], ["@docs/", "Docs are in @docs/ and tasks via @taskmaster\n"], ["a folder with a dot", "See @my.mdx/ for them\n"]])("%s is a folder: nothing in it is imported", async (_name, line) => {
    const cwd = repo({ "AGENTS.md": TEXT, "CLAUDE.md": `# Claude\n${line}`, "src/a.ts": "x\n", "docs/a.txt": "x\n", "my.mdx/a.txt": "x\n" });
    expect((await why(cwd, "AGENTS.md")).agents[0]).toMatchObject({ answer: "no", detail: "CLAUDE.md is here and doesn't import it" });
    const said = [JSON.stringify(await claude(cwd)), JSON.stringify((await json<{ tools: unknown[] }>(cwd, ["budget"])).tools), ...(await rules(cwd)).map((f) => f.message)].join("\n");
    expect(said).not.toMatch(/doesn't open|[Uu]nless|could import|name ends in/);
    expect(said).toContain("Claude Code skips this AGENTS.md because CLAUDE.md exists");
  });

  test("a subfolder's CLAUDE.md that imports r.txt: lint says unless, as loads and why do", async () => {
    const cwd = repo({ "AGENTS.md": TEXT, "CLAUDE.md": "# C\n", "sub/CLAUDE.md": "# sub\n@r.txt\n", "sub/r.txt": "t\n" });
    expect((await why(cwd, "AGENTS.md")).agents[0]!.answer).toBe("depends");
    const f = (await rules(cwd)).filter((x) => x.ruleId === "agents-md-shadowed");
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/^Unless sub\/r\.txt imports it \(sub\/CLAUDE\.md imports that file/);
  });

  test("x.mdx and x.markdown inside an imported file: one warning that names the file", async () => {
    const cwd = repo({ "CLAUDE.md": "# C\n@a.md\n", "a.md": "text a\n@x.mdx\n@gone.mdx\n@p.png\n", "x.mdx": "# x\n@nope.md\n", "p.png": "p" });
    const f = (await rules(cwd)).filter((x) => x.ruleId === "broken-import");
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ path: "CLAUDE.md", line: 2, severity: "warning" });
    expect(f[0]!.message).toMatch(/the import at a\.md line 2 is not loaded: Claude Code doesn't load an import whose name ends in \.mdx/);
  });
  test("lint knows .markdown as well as .mdc and .mdx", async () => {
    const f = (await rules(repo({ "CLAUDE.md": "# C\n@x.markdown\n", "x.markdown": "x\n" }))).filter((x) => x.ruleId === "broken-import");
    expect(f.map((x) => x.message).join()).toContain("name ends in .markdown");
  });
  test("lint doesn't follow a name that doesn't load, whatever it links to", async () => {
    const cwd = repo({ "CLAUDE.md": "# C\n@t.tpl\n@u.tpl\n", "t.tpl": "->r.txt", "r.txt": "r\n", "u.tpl": "->u.md", "u.md": "@gone/missing.md\n" });
    expect((await rules(cwd)).filter((f) => f.path === "CLAUDE.md")).toEqual([]);
  });

  test.each(["package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "tsconfig.base.json", "empty.txt"])("%s holds no imports, so there's no maybe", async (name) => {
    const cwd = repo({ "AGENTS.md": TEXT, "CLAUDE.md": `# C\nIt's in @${name}\n`, [name]: name === "empty.txt" ? "" : '{"devDependencies":{"@types/node":"1"}}\n' });
    expect((await why(cwd, "AGENTS.md")).agents[0]!.answer).toBe("no");
    const p = await claude<{ steps: Array<{ path: string }>; warnings: string[] }>(cwd);
    expect(p.steps.map((s) => s.path)).toContain(name); // it does load
    expect(p.warnings.join()).not.toMatch(/unless|doesn't open/);
    expect((await rules(cwd)).find((f) => f.ruleId === "agents-md-shadowed")!.message).toMatch(/^Claude Code skips/);
  });
  test("another .json could be notes: still a maybe", async () => {
    expect((await why(repo({ "AGENTS.md": TEXT, "CLAUDE.md": "@notes.json\n", "notes.json": "{}\n" }), "AGENTS.md")).agents[0]!.answer).toBe("depends");
  });

  test("600 rules: lint AGENTS.md agrees with the full lint", async () => {
    const files: Record<string, string> = { "AGENTS.md": TEXT, "CLAUDE.md": "# C\n" };
    for (let i = 0; i < 599; i++) files[`.claude/rules/r${String(i).padStart(3, "0")}.md`] = `# r${i}\n`;
    files[".claude/rules/z/zz.md"] = "@../../../AGENTS.md\n";
    const cwd = repo(files);
    for (const a of [[], ["AGENTS.md"]]) expect((await rules(cwd, ...a)).filter((f) => f.ruleId === "agents-md-shadowed"), a.join()).toEqual([]);
  });
  test("a rules folder too big to look through: lint says so", async () => {
    const files: Record<string, string> = { "AGENTS.md": TEXT, "CLAUDE.md": "# C\n" };
    for (let i = 0; i < 5001; i++) files[`.claude/rules/n${i}.txt`] = "";
    const f = (await rules(repo(files), "AGENTS.md")).find((x) => x.ruleId === "agents-md-shadowed");
    expect(f!.message).toContain("asitis didn't look at every rule: .claude/rules holds too many files");
  });

  test("a glob note names every pattern that needs **/", async () => {
    const mdc = (globs: string): string => `---\ndescription: d\nglobs: ${globs}\nalwaysApply: false\n---\nUse type hints in every function here.\n`;
    const cwd = repo({ ".cursor/rules/two.mdc": mdc("*.py, *.ts"), ".cursor/rules/three.mdc": mdc("*.py, *.ts, ?.tsx"), ".cursor/rules/deep.mdc": mdc("*.py, nowhere/**"), "src/x.py": "", "src/y.ts": "" });
    const of = (all: Finding[], n: string): string => all.find((f) => f.path === `.cursor/rules/${n}.mdc` && f.ruleId === "path-rule-matches-nothing")!.message;
    const all = await rules(cwd);
    expect(of(all, "two")).toContain("Write '**/*.py' and '**/*.ts' if you mean every folder");
    expect(of(all, "three")).toContain("Write '**/*.py', '**/*.ts' and '**/?.tsx' if you mean every folder");
    expect(of(all, "deep")).toContain("Write '**/*.py' if you mean every folder");
  });

  test.each<[string, Record<string, string>]>([
    ["the root's rule", { ".claude/rules/a.md": "# r\n@../../AGENTS.md\n" }],
    ["sub's own rule", { "sub/.claude/rules/a.md": "# r\n@../../../AGENTS.md\n" }],
  ])("started in sub, %s imports AGENTS.md: it waits for approval, and @AGENTS.md in CLAUDE.md would too", async (_name, files) => {
    // 2.1.357, 31 December 2026: claude -p started in sub loaded it neither from the rule nor from CLAUDE.md.
    type P = { warnings: string[]; steps: Array<{ path: string; trigger: string }> };
    for (const [md, more] of [["# C\n", files], ["# C\n@AGENTS.md\n", {}]] as const) {
      const p = await claude<P>(repo({ "AGENTS.md": TEXT, "CLAUDE.md": md, "sub/a.ts": "x\n", ...more }), "sub");
      expect(p.steps.find((s) => s.path === "AGENTS.md")!.trigger).toBe("on-approval");
      expect(p.warnings.join("\n")).toMatch(/outside sub \(AGENTS\.md\)\. Claude Code loads it only after you approve/);
      expect(p.warnings.join("\n")).not.toContain("ignores AGENTS.md");
    }
  });
});
