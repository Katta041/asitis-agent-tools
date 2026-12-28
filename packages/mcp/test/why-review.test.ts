// What an independent review of asitis why found on 28 December 2026, and the same mistakes nearby. The
// Claude Code side of each table is a real 2.1.357 session (claude -p, macOS, project settings only).
import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { connect, tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));
function repo(files: Record<string, string>): string {
  const t = tempDir("asitis-review-");
  temps.push(t.cleanup);
  mkdirSync(path.join(t.dir, ".git"));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}
async function cli(cwd: string, args: string[], tty = false): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const io: CliIO = { out: (s) => void (out += s), err: (s) => void (err += s), cwd, nodeVersion: process.versions.node, debug: false, ...(tty ? { tty: true } : {}) };
  const code = await run(args, io);
  return { code, out, err };
}
interface Step { path: string; trigger: string; counted: boolean; kind: string }
interface Plan { tool: string; steps: Step[]; skipped: Array<{ path: string; reason: string }>; warnings: string[] }
/** How loads has a file for Claude Code: its trigger, "skipped: why", or null when it isn't mentioned. */
async function loads(cwd: string, file: string, from?: string): Promise<string | null> {
  const r = await cli(cwd, ["loads", ...(from ? [from] : []), "--root", cwd, "--tool", "claude-code", "--format", "json"]);
  const p = (JSON.parse(r.out) as { tools: Plan[] }).tools[0]!;
  const s = p.steps.find((x) => x.path === file && (x.kind === "file" || x.kind === "import"));
  const k = p.skipped.find((x) => x.path === file);
  expect(s && k, `${file} is both loaded and skipped`).toBeFalsy();
  return s ? s.trigger : k ? `skipped: ${k.reason}` : null;
}
async function why(cwd: string, file: string, from?: string): Promise<{ answer: string; detail: string; matches?: number | null }> {
  const r = await cli(cwd, ["why", file, "--tool", "claude-code", "--format", "json", ...(from ? ["--from", from] : [])]);
  return (JSON.parse(r.out) as { agents: Array<{ answer: string; detail: string; matches?: number | null }> }).agents[0]!;
}
async function lint(cwd: string): Promise<Array<{ ruleId: string; path: string; message: string; severity: string }>> {
  return (JSON.parse((await cli(cwd, ["lint", "--format", "json"])).out) as { findings: Array<{ ruleId: string; path: string; message: string; severity: string }> }).findings;
}



interface Row { tool: string; answer: string; detail: string }
interface Report { agents: Row[]; headline: string | null; fix: string | null; notes: string[] }
const report = async (cwd: string, file: string, ...args: string[]): Promise<Report> => JSON.parse((await cli(cwd, ["why", file, "--format", "json", ...args])).out) as Report;
const row = (r: Report, tool: string): Row => r.agents.find((x) => x.tool === tool)!;
const AG = "Use pnpm for every install, never npm.\n";
const agent = (name: string, d = "d"): string => `---\nname: ${name}\ndescription: ${d}\n---\nGo\n`;

describe("a root that isn't the repository root", () => {
  test("AGENTS.md in pkg: no plain Yes, since a CLAUDE.md above would switch it off", async () => {
    const cwd = repo({ "CLAUDE.md": "Prefer small pull requests.\n", "pkg/AGENTS.md": AG, "pkg/CLAUDE.md.txt": "" });
    const r = await report(path.join(cwd, "pkg"), "AGENTS.md");
    expect(row(r, "claude-code").answer).toBe("depends");
    expect(row(r, "claude-code").detail).toContain("above");
    expect(r.notes.join()).toMatch(/--root <repository root>/);
    expect(row(await report(path.join(cwd, "pkg"), "AGENTS.md", "--root", cwd), "claude-code").answer).toBe("no");
    expect((await report(cwd, "CLAUDE.md")).notes).toEqual([]);
  });
  test("a CLAUDE.md there still loads, and so does an AGENTS.md it imports", async () => {
    const cwd = repo({ "pkg/CLAUDE.md": "@AGENTS.md\n", "pkg/AGENTS.md": AG });
    for (const f of ["CLAUDE.md", "AGENTS.md"]) expect(row(await report(path.join(cwd, "pkg"), f), "claude-code").answer, f).toBe("yes");
  });
});

test("MCP with two roots: a file in the second one is refused, not answered from the first", async () => {
  const one = repo({ "AGENTS.md": AG });
  const two = repo({ "AGENTS.md": AG, "CLAUDE.md": "x\n" });
  const c = await connect([one, two]);
  try {
    for (const f of ["AGENTS.md", "CLAUDE.md"]) {
      const r = await c.call("load_plan", { file: path.join(two, f) });
      expect(r.isError, f).toBe(true);
      expect(r.text).toMatch(/another allowed folder/);
    }
    const ok = await c.call("load_plan", { file: path.join(one, "AGENTS.md") });
    expect(ok.isError ?? false).toBe(false);
  } finally {
    await c.close();
  }
});

describe("agent settings aren't called files agents don't load", () => {
  test.each([".mcp.json", ".claude/settings.json", ".claude/settings.local.json", ".codex/config.toml", ".codex/agents/x.toml", ".cursor/mcp.json", ".cursor/hooks.json", ".gemini/commands/x.toml", ".gemini/settings.json", ".vscode/mcp.json", ".github/mcp.json", ".github/hooks/x.json", ".grok/config.toml", "opencode.json", ".claude/hooks/run.sh", ".kiro/settings/mcp.json", ".claude-plugin/plugin.json"])("%s", async (f) => {
    const h = (await report(repo({ [f]: "{}\n" }), f)).headline!;
    expect(h).toMatch(/doesn't cover/);
    expect(h).not.toMatch(/isn't a file agents load/);
  });
  test("README.md, code and a skill's own files still get the old answers", async () => {
    const cwd = repo({ "README.md": "x\n", "src/a.json": "{}\n", ".claude/skills/s/SKILL.md": agent("s"), ".claude/skills/s/x.json": "{}\n" });
    for (const f of ["README.md", "src/a.json"]) expect((await report(cwd, f)).headline, f).toMatch(/isn't a file agents load by themselves/);
    expect((await report(cwd, ".claude/skills/s/x.json")).headline).toMatch(/part of the skill/);
  });
});

describe("Copilot CLI and Copilot in VS Code read different files", () => {
  test.each([["CLAUDE.md"], [".claude/CLAUDE.md"], ["GEMINI.md"]])("%s: Copilot CLI finds it, and the answer says which Copilot", async (f) => {
    const r = row(await report(repo({ [f]: AG }), f, "--tool", "copilot"), "copilot");
    expect(r.answer).toBe("depends");
    expect(r.detail).toMatch(/^Copilot CLI loads it when a session starts/);
    expect(r.detail).toContain("VS Code");
  });
  test("one below the start folder waits for a file there", async () => {
    const r = row(await report(repo({ "p/CLAUDE.md": AG }), "p/CLAUDE.md", "--tool", "copilot"), "copilot");
    expect(r).toMatchObject({ answer: "depends" });
    expect(r.detail).toMatch(/Copilot CLI loads it once it works on a file in p/);
  });
  test("what copilot-instructions.md, AGENTS.md or CLAUDE.md imports", async () => {
    for (const by of [".github/copilot-instructions.md", "AGENTS.md", "CLAUDE.md"]) {
      const r = await report(repo({ [by]: `@${by.startsWith(".github") ? "../" : ""}docs/a.md\n`, "docs/a.md": AG }), "docs/a.md");
      expect(row(r, "copilot"), by).toMatchObject({ answer: "depends" });
      expect(row(r, "copilot").detail).toMatch(/Copilot CLI/);
      expect(r.headline, by).not.toMatch(/nothing they load imports it/);
    }
    // Not from GEMINI.md, by GitHub's page.
    expect((await report(repo({ "GEMINI.md": "@docs/a.md\n", "docs/a.md": AG }), "docs/a.md")).agents.find((x) => x.tool === "copilot")).toBeUndefined();
  });
  test("AGENTS.md is the same for both", async () => {
    expect(row(await report(repo({ "AGENTS.md": AG }), "AGENTS.md"), "copilot").answer).toBe("yes");
  });
});

describe("fixes", () => {
  test("@AGENTS.md in CLAUDE.md keeps lint's caveat about Copilot CLI", async () => {
    const cwd = repo({ "CLAUDE.md": "Prefer small pull requests.\n", "AGENTS.md": AG });
    expect((await report(cwd, "AGENTS.md")).fix).toMatch(/@AGENTS\.md to CLAUDE\.md.*Copilot CLI.*twice.*symlink/);
  });
  test("a rename works for a file Git doesn't track", async () => {
    const cwd = repo({ ".claude/rules/a.mdc": AG });
    const fix = (await report(cwd, ".claude/rules/a.mdc")).fix!;
    expect(fix).toMatch(/if Git doesn't track it/);
    execFileSync("mv", [".claude/rules/a.mdc", ".claude/rules/a.md"], { cwd });
    expect(row(await report(cwd, ".claude/rules/a.md"), "claude-code").answer).toBe("yes");
    expect((await lint(cwd)).filter((f) => /git mv/.test(f.message))).toEqual([]);
  });
  test("lint's rename says the same", async () => {
    const f = (await lint(repo({ ".claude/rules/a.mdc": AG }))).filter((x) => /git mv/.test(x.message));
    for (const x of f) expect(x.message).toMatch(/if Git doesn't track it/);
  });
});

describe("two subagents with one name", () => {
  test("in one folder: only one loads, and asitis doesn't pick", async () => {
    // 2.1.357 listed b.md here, z.md of m, z and sub/a, and b/x.md of a/x and b/x.
    const cwd = repo({ ".claude/agents/a.md": agent("rev"), ".claude/agents/b.md": agent("rev"), ".claude/agents/c.md": agent("other"), ".claude/agents/d.md": "---\nname: other\n---\nx\n" });
    for (const f of ["a", "b"]) {
      const r = row(await report(cwd, `.claude/agents/${f}.md`), "claude-code");
      expect(r.answer).toBe("depends");
      expect(r.detail).toContain(f === "a" ? "b.md" : "a.md");
    }
    // d.md has no description, so it isn't in the running.
    expect(row(await report(cwd, ".claude/agents/c.md"), "claude-code").answer).toBe("yes");
  });
  test("names that differ in case are two subagents, and two skills with one name both load", async () => {
    const cwd = repo({ ".claude/agents/a.md": agent("Rev"), ".claude/agents/b.md": agent("rev"), ".claude/skills/s/SKILL.md": agent("same"), ".claude/skills/t/SKILL.md": agent("same") });
    for (const f of [".claude/agents/a.md", ".claude/agents/b.md", ".claude/skills/s/SKILL.md", ".claude/skills/t/SKILL.md"]) expect(row(await report(cwd, f), "claude-code").answer, f).toBe("yes");
  });
});

/** An import written each way, and whether Claude Code followed it. */
const IMPORTS: Array<[string, boolean]> = [
  ["<b>@{}</b>", true],
  ["<a href=\"{0}\">@{0}</a>", true],
  ["@{}</b>", true],
  ["\\@{}", false],
  ["text <span>@{}</span> more", true],
  ["<div>@{}</div>", false],
  ["@{}<br>", true],
  ["<p>@{}</p>", false],
  ["- <b>@{}</b>", true],
  ["| a | @{} |", true],
  ["|@{}|", false],
  ["> @{}", true],
  ["(@{})", false],
  ["\"@{}\"", false],
  ["'@{}'", false],
  ["*@{}*", true],
  ["~~@{}~~", false],
  ["see:@{}", false],
  ["@{};", true],
  ["1. @{}", true],
  ["# @{}", true],
  ["- [ ] @{}", true],
  ["![x](@{})", false],
  ["<@{}>", false],
  ["<!-- x --> @{}", true],
  ["&@{}", false],
  ["a@{}", false],
  ["@{}.", true],
  ["@{},", true],
  ["@{}]", true],
  ["@{}<", false],
  ["<details>\n@{}\n</details>", false],
  ["<details>\n\n@{}\n\n</details>", true],
  ["<summary>@{}</summary>", false],
  ["    @{}", false],
  ["\\\\@{}", true],
  ["_@{}_", true],
  ["@{}|", false],
  ["x=@{}", false],
  ["/@{}", false],
  ["* @{}", true],
];
test.each(IMPORTS)("an import written as %j", async (how, loaded) => {
  const r = row(await report(repo({ "CLAUDE.md": `Root.\n\n${how.replaceAll("{0}", "x.md").replaceAll("{}", "x.md")}\n`, "x.md": AG }), "x.md", "--tool", "claude-code"), "claude-code");
  // Can't tell is fine either way; a No for one that loads, or a Yes for one that doesn't, isn't.
  if (loaded) expect(r?.answer).toMatch(/^(?:yes|unknown)$/);
  else expect(r?.answer ?? "no").toMatch(/^(?:no|unknown)$/);
});
test("AGENTS.md imported inside a tag isn't a No", async () => {
  for (const how of ["<b>@AGENTS.md</b>", '<a href="AGENTS.md">@AGENTS.md</a>', "@AGENTS.md</b>"]) expect(row(await report(repo({ "CLAUDE.md": `Root.\n\n${how}\n`, "AGENTS.md": AG }), "AGENTS.md"), "claude-code").answer, how).toBe("unknown");
});

/** A CLAUDE.md with only this in it, and whether Claude Code read the AGENTS.md beside it. */
const NEARLY_BLANK: Array<[string, boolean]> = [
  ["<!-- a --><!-- b -->\n", true],
  ["<!-- a --> <!-- b -->\n", true],
  ["<!-- a --><!-- b --><!-- c -->\n", true],
  ["<!-- a\nb --><!-- c -->\n", true],
  ["<!-- a --> <!-- b\nc -->\n", false],
  ["<!-- a --> hi\n", false],
  ["  <!-- a -->\n", true],
  ["    <!-- a -->\n", false],
  ["<!--->\n", false],
  ["<!---->\n", true],
  ["- <!-- a -->\n", false],
  ["<!-- a -->\n\n<!-- b -->\n", true],
  ["<!-- a -->\r\n<!-- b --><!-- c -->\r\n", true],
  ["<!-- a --!>\n", false],
  ["<!doctype x>\n", false],
  ["<div></div>\n", false],
  ["---\na: b\n---\n<!-- a --><!-- b -->\n", true],
  ["```\n```\n", false],
  ["[a]: http://x\n", false],
  ["\u00a0\n", true],
  ["\u200b\n", false],
  ["---\n", false],
  ["---\na: b\n", false],
];
test.each(NEARLY_BLANK)("a CLAUDE.md holding %j", async (body, agents) => {
  const cwd = repo({ "CLAUDE.md": body, "AGENTS.md": AG });
  expect(row(await report(cwd, "AGENTS.md"), "claude-code").answer).toBe(agents ? "yes" : "no");
  expect((await loads(cwd, "CLAUDE.md"))!.startsWith("skipped")).toBe(agents);
  expect((await lint(cwd)).some((f) => f.ruleId === "agents-md-shadowed")).toBe(!agents);
});

describe("files with nothing in them", () => {
  test.each(["", " \n", "---\nx: y\n---\n", "<!-- a -->\n", "---\nx: y\n---\n<!-- a --><!-- b -->\n", "---\npaths: src/**\n---\n"])("a rule holding %j", async (body) => {
    const cwd = repo({ ".claude/rules/a.md": body, "src/a.ts": "" });
    expect((await why(cwd, ".claude/rules/a.md")).answer).toBe("no");
    expect(await loads(cwd, ".claude/rules/a.md")).toMatch(/^skipped: /);
  });
  test("one that imports something still brings it in", async () => {
    const cwd = repo({ ".claude/rules/a.md": "<!-- a -->\n@../../x.md\n", "x.md": AG });
    expect((await why(cwd, "x.md")).answer).toBe("yes");
  });
  test("an imported blank file, a nested blank AGENTS.md and an empty AGENTS.md", async () => {
    const cwd = repo({ "CLAUDE.md": "@e.md\nx\n", "e.md": "<!-- a -->\n" });
    expect((await why(cwd, "e.md")).answer).toBe("no");
    const two = repo({ "AGENTS.md": "", "p/AGENTS.md": "<!-- a -->\n" });
    for (const f of ["AGENTS.md", "p/AGENTS.md"]) { expect((await why(two, f)).answer).toBe("no"); expect(await loads(two, f)).toMatch(/^skipped/); }
  });
});

describe("smaller things", () => {
  test("a blank CLAUDE.md beside the file: the fix is a line in it, not a new file", async () => {
    const cwd = repo({ "CLAUDE.md": "Root rule.\n", "p/CLAUDE.md": "", "p/AGENTS.md": AG });
    expect((await report(cwd, "p/AGENTS.md")).fix).toMatch(/add the line @AGENTS\.md to p\/CLAUDE\.md/);
  });
  test("a CLAUDE.md link to nothing is called that", async () => {
    const cwd = repo({ "AGENTS.md": AG });
    symlinkSync("gone.md", path.join(cwd, "CLAUDE.md"));
    expect((await cli(cwd, ["why", "CLAUDE.md"])).err).toMatch(/a symlink to a file that isn't there/);
  });
  test("very long patterns are cut in JSON", async () => {
    const cwd = repo({ ".claude/rules/a.md": `---\npaths:\n${`  - "src/${"x".repeat(9000)}"\n`.repeat(6)}---\nx\n` });
    expect((await cli(cwd, ["why", ".claude/rules/a.md", "--format", "json"])).out.length).toBeLessThan(12_000);
  });
});
