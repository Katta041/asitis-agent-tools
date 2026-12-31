// What Copilot, Gemini CLI, Cursor and Codex read, from their docs and source as they stood on 28 December
// 2026 (links in load/sources.ts), and the fixes asitis why must not suggest because following them
// would lose text or make a skill less safe.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { connect, tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

/** A throwaway Git repository. A value starting with "->" is a symlink. */
function repo(files: Record<string, string>): string {
  const t = tempDir("asitis-vendors-");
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
async function cli(cwd: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const io: CliIO = { out: (s) => void (out += s), err: (s) => void (err += s), cwd, nodeVersion: process.versions.node, debug: false };
  const code = await run(args, io);
  return { code, out, err };
}
interface Row { tool: string; answer: string; detail: string; basis: string | null; source: string | null; matches?: number | null; surface?: string; otherSurfaces?: Array<{ surfaces: string[]; answer: string; detail: string; basis: string; matches?: number | null }> }
interface Report { agents: Row[]; ownFolder: { agents: Row[] } | null; headline: string | null; fix: string | null; notes: string[] }
const report = async (cwd: string, file: string, ...args: string[]): Promise<Report> => {
  const r = await cli(cwd, ["why", file, "--format", "json", ...args]);
  expect(r.err).toBe("");
  return JSON.parse(r.out) as Report;
};
const ask = async (cwd: string, tool: string, file: string, ...args: string[]): Promise<Row> => (await report(cwd, file, "--tool", tool, ...args)).agents[0]!;
interface Step { path: string; kind: string; trigger: string; counted: boolean; tokens: number; note?: string; when: string; basis: string }
interface Loads { tools: Array<{ tool: string; totals: { launchTokens: number }; steps: Step[]; skipped: Array<{ path: string; reason: string }>; notes: string[] }> }
const loads = async (cwd: string, tool: string, dir = "."): Promise<Loads["tools"][number]> => (JSON.parse((await cli(cwd, ["loads", dir, "--tool", tool, "--format", "json"])).out) as Loads).tools[0]!;
const skill = (name: string, extra = "", body = "Body\n"): string => `---\nname: ${name}\ndescription: Does a thing\n${extra}---\n\n${body}`;
const AG = "Use pnpm for every install, never npm.\n";
const NESTED = { "pkg/x.ts": "", "pkg/deep/y.ts": "" };

// The answers are Copilot CLI's, from the runs of 1.0.129 on 31 December 2026 (copilot-lab-1231.test.ts has one test per difference).
describe("Copilot: VS Code's default harness and Copilot CLI are one runtime", () => {
  test.each([["CLAUDE.md"], [".claude/CLAUDE.md"], ["GEMINI.md"], ["AGENTS.md"], [".github/copilot-instructions.md"], [".claude/rules/a.md"], [".claude/rules/api/b.md"]])("%s loads at the start", async (f) => {
    const cwd = repo({ [f]: AG });
    const r = await ask(cwd, "copilot", f);
    expect(r).toMatchObject({ answer: "yes", basis: "tested", detail: "when a session starts" });
    expect(r.source).toContain("copilot CLI 1.0.129 (headless, macOS)");
    expect(r.source).toContain("docs.github.com/en/copilot");
    const p = await loads(cwd, "copilot");
    expect(p.steps).toHaveLength(1);
    expect(p.steps[0]).toMatchObject({ trigger: "launch", counted: true });
  });
  test.each([["pkg/CLAUDE.md"], ["pkg/GEMINI.md"], ["pkg/AGENTS.md"], ["pkg/.github/copilot-instructions.md"]])("%s: later from the root, at the start from pkg and below", async (f) => {
    const cwd = repo({ [f]: AG, ...NESTED });
    expect(await ask(cwd, "copilot", f)).toMatchObject({ answer: "later", detail: "when the agent views a file in pkg" });
    for (const from of ["pkg", "pkg/deep"]) expect((await ask(cwd, "copilot", f, "--from", from)).answer, from).toBe("yes");
    expect((await report(cwd, f)).headline).toBeNull();
  });
  test("root files load in a session started below, up to the Git root and no further", async () => {
    const files = { "CLAUDE.md": AG, "GEMINI.md": AG, ".github/copilot-instructions.md": AG, ...NESTED };
    const cwd = repo(files);
    for (const f of ["CLAUDE.md", "GEMINI.md", ".github/copilot-instructions.md"]) expect((await ask(cwd, "copilot", f, "--from", "pkg/deep")).answer, f).toBe("yes");
    const inner = repo({ ...files, "pkg/.git/HEAD": "x\n" });
    const r = await ask(inner, "copilot", "CLAUDE.md", "--from", "pkg");
    expect(r.answer).toBe("no");
    expect(r.detail).toContain("above pkg, the Git root");
  });
  test("a folder beside the start folder loads once the agent views a file there", async () => {
    expect(await ask(repo({ "other/CLAUDE.md": AG, ...NESTED }), "copilot", "other/CLAUDE.md", "--from", "pkg")).toMatchObject({ answer: "later", detail: "when the agent views a file in other", basis: "tested" });
  });
  test(".claude/rules with paths or applyTo wait for a matching file", async () => {
    for (const key of ["paths", "applyTo"]) {
      const cwd = repo({ ".claude/rules/a.md": `---\n${key}: "pkg/**/*.ts"\n---\n${AG}`, ".claude/rules/b.md": `---\n${key}: "nope/**"\n---\n${AG}`, ...NESTED });
      expect(await ask(cwd, "copilot", ".claude/rules/a.md"), key).toMatchObject({ answer: "later", matches: 2 });
      expect((await ask(cwd, "copilot", ".claude/rules/b.md")).answer, key).toBe("not-now");
      // Nothing but the table that lists the two rules.
      expect((await loads(cwd, "copilot")).steps.filter((s) => s.trigger === "launch" && s.counted).map((s) => s.kind)).toEqual(["listing"]);
    }
  });
  test("a pattern without a slash matches at any depth in Copilot CLI, and at the root only by VS Code's and GitHub's pattern tables", async () => {
    const cwd = repo({ ".github/instructions/a.instructions.md": `---\napplyTo: "*.ts"\n---\n${AG}`, ...NESTED });
    const deep = await ask(cwd, "copilot", ".github/instructions/a.instructions.md");
    expect(deep).toMatchObject({ answer: "later", matches: 2, basis: "tested", surface: "cli" });
    expect(deep.otherSurfaces).toEqual([expect.objectContaining({ surfaces: ["vscode", "cloud-agent"], answer: "not-now", matches: 0, basis: "documented" })]);
    const flat = await ask(repo({ ".github/instructions/a.instructions.md": `---\napplyTo: "*.ts"\n---\n${AG}`, "x.ts": "" }), "copilot", ".github/instructions/a.instructions.md");
    expect(flat).toMatchObject({ answer: "later", matches: 1 });
    expect(flat.otherSurfaces).toBeUndefined();
  });
  test("an instructions file with no applyTo: Copilot CLI sends it at launch, and VS Code's docs don't say it loads", async () => {
    const cwd = repo({ ".github/instructions/a.instructions.md": AG });
    const r = await ask(cwd, "copilot", ".github/instructions/a.instructions.md");
    expect(r).toMatchObject({ answer: "yes", basis: "tested", surface: "cli" });
    expect(r.otherSurfaces).toEqual([expect.objectContaining({ answer: "unknown", basis: "documented" })]);
    expect((await loads(cwd, "copilot")).totals.launchTokens).toBeGreaterThan(0);
  });
  test("excludeAgent: cloud-agent keeps a file out of Copilot CLI too, and code-review doesn't", async () => {
    for (const v of ['"cloud-agent"', '"code-review, cloud-agent"', "[cloud-agent]"]) {
      const r = await ask(repo({ ".github/instructions/a.instructions.md": `---\napplyTo: "**"\nexcludeAgent: ${v}\n---\n${AG}`, ...NESTED }), "copilot", ".github/instructions/a.instructions.md");
      expect(r.answer, v).toBe("no");
      expect(r.detail).toContain("excludeAgent");
    }
    expect((await ask(repo({ ".github/instructions/a.instructions.md": `---\napplyTo: "**"\nexcludeAgent: "code-review"\n---\n${AG}`, ...NESTED }), "copilot", ".github/instructions/a.instructions.md")).answer).toBe("yes");
  });
  test("imports of AGENTS.md, CLAUDE.md and copilot-instructions.md load; GEMINI.md's and a rule's don't", async () => {
    for (const by of [".github/copilot-instructions.md", "AGENTS.md", "CLAUDE.md"]) {
      const cwd = repo({ [by]: `@${by.startsWith(".github") ? "../" : ""}docs/a.md\n`, "docs/a.md": "@b.md\n", "docs/b.md": AG });
      expect(await ask(cwd, "copilot", "docs/a.md"), by).toMatchObject({ answer: "yes", detail: `when a session starts, imported by ${by}` });
      expect((await ask(cwd, "copilot", "docs/b.md")).answer, by).toBe("yes");
      expect((await loads(cwd, "copilot")).steps.filter((s) => s.counted).map((s) => s.path)).toEqual([by, "docs/a.md", "docs/b.md"]);
    }
    for (const by of ["GEMINI.md", ".claude/rules/r.md"]) expect((await report(repo({ [by]: "@docs/a.md\n", "docs/a.md": AG, ".claude/rules/docs/a.txt": "" }), "docs/a.md", "--tool", "copilot")).agents, by).toEqual([]);
  });
  test("AGENTS.md imported by CLAUDE.md counts twice, as lint says; a symlink and an identical copy once", async () => {
    const one = (await loads(repo({ "AGENTS.md": AG }), "copilot")).totals.launchTokens;
    const twice = await loads(repo({ "AGENTS.md": AG, "CLAUDE.md": "@AGENTS.md\n" }), "copilot");
    expect(twice.steps.filter((s) => s.path === "AGENTS.md" && s.counted)).toHaveLength(2);
    expect(twice.totals.launchTokens).toBeGreaterThan(2 * one - 1);
    for (const body of ["->AGENTS.md", AG]) {
      const cwd = repo({ "AGENTS.md": AG, "CLAUDE.md": body });
      expect((await loads(cwd, "copilot")).totals.launchTokens, body).toBe(one);
      expect((await ask(cwd, "copilot", "CLAUDE.md")).answer, body).toBe("yes");
    }
  });
  test("CLAUDE.local.md and prompt files: only the older Local harness", async () => {
    for (const f of ["CLAUDE.local.md", ".github/prompts/x.prompt.md"]) {
      const r = await ask(repo({ [f]: AG }), "copilot", f);
      expect(r.answer, f).toBe("depends");
      expect(r.detail, f).toContain("Local harness");
    }
  });
  test.each([[".cursorrules"], [".cursor/rules/a.mdc"], [".windsurfrules"], [".clinerules/a.md"], [".kiro/steering/a.md"], ["AGENTS.override.md"]])("%s isn't on the list in its docs", async (f) => {
    const r = await ask(repo({ [f]: AG }), "copilot", f);
    expect(r).toMatchObject({ answer: "no", basis: "documented" });
    expect(r.detail).toMatch(/its docs list .*AGENTS\.md.*CLAUDE\.md.*GEMINI\.md/);
  });
});

describe("Copilot: skills, commands and agents", () => {
  test.each([[".github/skills"], [".agents/skills"], [".claude/skills"]])("a skill in %s", async (d) => {
    expect((await ask(repo({ [`${d}/s/SKILL.md`]: skill("s") }), "copilot", `${d}/s/SKILL.md`)).answer).toBe("yes");
  });
  test(".copilot/skills needs a trusted folder", async () => {
    const r = await ask(repo({ ".copilot/skills/s/SKILL.md": skill("s") }), "copilot", ".copilot/skills/s/SKILL.md");
    expect(r.answer).toBe("yes");
    expect(r.detail).toMatch(/trusted/);
  });
  test("three skills with one name: .github, then .agents, then .claude", async () => {
    const cwd = repo({ ".github/skills/a/SKILL.md": skill("s"), ".agents/skills/b/SKILL.md": skill("s"), ".claude/skills/c/SKILL.md": skill("s") });
    expect((await ask(cwd, "copilot", ".github/skills/a/SKILL.md")).answer).toBe("yes");
    for (const f of [".agents/skills/b/SKILL.md", ".claude/skills/c/SKILL.md"]) {
      const r = await ask(cwd, "copilot", f);
      expect(r.answer, f).toBe("no");
      expect(r.detail).toContain(".github/skills/a/SKILL.md has the same name");
    }
  });
  test("one skill linked into two folders isn't replaced by itself, and a broken one replaces nothing", async () => {
    const linked = repo({ ".agents/skills/s/SKILL.md": skill("s"), ".claude/skills": "->../.agents/skills" });
    expect((await ask(linked, "copilot", ".claude/skills/s/SKILL.md")).answer).toBe("yes");
    const broken = repo({ ".github/skills/s/SKILL.md": "No frontmatter\n", ".claude/skills/s/SKILL.md": skill("s") });
    expect((await ask(broken, "copilot", ".claude/skills/s/SKILL.md")).answer).toBe("yes");
  });
  test("a .claude command, and a skill with its name", async () => {
    const cmd = "---\ndescription: Ship it\n---\nShip\n";
    expect((await ask(repo({ ".claude/commands/ship.md": cmd }), "copilot", ".claude/commands/ship.md")).answer).toBe("yes");
    expect((await ask(repo({ ".claude/commands/ship.md": `---\ndisable-model-invocation: true\n---\nShip\n` }), "copilot", ".claude/commands/ship.md")).answer).toBe("depends");
    const r = await ask(repo({ ".claude/commands/ship.md": cmd, ".agents/skills/x/SKILL.md": skill("ship") }), "copilot", ".claude/commands/ship.md");
    expect(r.answer).toBe("no");
    expect(r.detail).toContain(".agents/skills/x/SKILL.md");
  });
  test("agents: from the start folder up, .github before .claude, by file name", async () => {
    const a = "---\nname: any\ndescription: Reviews\n---\nx\n";
    for (const f of [".claude/agents/r.md", ".github/agents/r.agent.md", ".github/agents/r.md"]) expect((await ask(repo({ [f]: a }), "copilot", f)).answer, f).toBe("yes");
    const cwd = repo({ ".claude/agents/r.md": a, ".github/agents/r.agent.md": a, "pkg/.claude/agents/r.md": a, "pkg/.github/agents/q.md": a, ".github/agents/q.md": a, ...NESTED });
    expect((await ask(cwd, "copilot", ".claude/agents/r.md")).detail).toContain(".github/agents/r.agent.md has the same ID");
    // Every .github/agents folder comes before any .claude/agents, however near.
    expect((await ask(cwd, "copilot", "pkg/.claude/agents/r.md", "--from", "pkg")).answer).toBe("no");
    expect((await ask(cwd, "copilot", ".github/agents/q.md", "--from", "pkg")).answer).toBe("no");
    expect((await ask(cwd, "copilot", "pkg/.github/agents/q.md", "--from", "pkg")).answer).toBe("yes");
    expect((await ask(cwd, "copilot", "pkg/.github/agents/q.md")).answer).toBe("no");
  });
  test("an agent with infer: false waits for you, and one with no description can't be told", async () => {
    expect((await ask(repo({ ".github/agents/r.md": "---\ndescription: d\ninfer: false\n---\nx\n" }), "copilot", ".github/agents/r.md")).answer).toBe("depends");
    expect((await ask(repo({ ".github/agents/r.md": "x\n" }), "copilot", ".github/agents/r.md")).answer).toBe("unknown");
  });
});

describe("Gemini CLI: project files wait until you trust the folder", () => {
  test("GEMINI.md, a nested one, an import and a skill all say so", async () => {
    const cwd = repo({ "GEMINI.md": "@docs/a.md\n", "docs/a.md": AG, "pkg/GEMINI.md": AG, ".gemini/skills/s/SKILL.md": skill("s") });
    for (const [f, want] of [["GEMINI.md", "yes"], ["docs/a.md", "yes"], ["pkg/GEMINI.md", "later"], [".gemini/skills/s/SKILL.md", "yes"]] as const) {
      const r = await ask(cwd, "gemini-cli", f);
      expect(r.answer, f).toBe(want);
      expect(r.detail, f).toMatch(/once you trust the folder/);
    }
    expect((await loads(cwd, "gemini-cli")).notes.join(" ")).toMatch(/trust/);
    expect((await cli(cwd, ["budget"])).out).toMatch(/GEMINI\.md.*once you trust the folder/);
  });
  test(".gemini/GEMINI.md loads when a tool works on a file in .gemini, or in a session started there", async () => {
    const cwd = repo({ ".gemini/GEMINI.md": AG });
    expect(await ask(cwd, "gemini-cli", ".gemini/GEMINI.md")).toMatchObject({ answer: "later" });
    expect((await ask(cwd, "gemini-cli", ".gemini/GEMINI.md", "--from", ".gemini")).answer).toBe("yes");
    expect((await loads(cwd, "gemini-cli")).steps[0]).toMatchObject({ path: ".gemini/GEMINI.md", trigger: "on-read", counted: false });
  });
  test("two skills with one name: .agents replaces .gemini", async () => {
    const cwd = repo({ ".gemini/skills/a/SKILL.md": skill("s"), ".agents/skills/b/SKILL.md": skill("s") });
    const r = await ask(cwd, "gemini-cli", ".gemini/skills/a/SKILL.md");
    expect(r.answer).toBe("no");
    expect(r.detail).toContain(".agents/skills/b/SKILL.md has the same name");
    expect((await ask(cwd, "gemini-cli", ".agents/skills/b/SKILL.md")).answer).toBe("yes");
    // Characters that can't be in a file name become a dash before names are compared.
    expect((await ask(repo({ ".gemini/skills/a/SKILL.md": skill('"x:s"'), ".agents/skills/b/SKILL.md": skill("x-s") }), "gemini-cli", ".gemini/skills/a/SKILL.md")).answer).toBe("no");
    expect((await ask(repo({ ".gemini/skills/a/SKILL.md": skill("s"), ".agents/skills/b/SKILL.md": "no frontmatter\n" }), "gemini-cli", ".gemini/skills/a/SKILL.md")).answer).toBe("yes");
  });
  test("a .toml command gets an answer", async () => {
    const cwd = repo({ ".gemini/commands/git/commit.toml": 'prompt = "x"\n', "pkg/.gemini/commands/a.toml": 'prompt = "x"\n', ".gemini/commands/b.md": "x\n", ...NESTED });
    const r = await report(cwd, ".gemini/commands/git/commit.toml");
    expect(r.agents.map((a) => a.tool)).toEqual(["gemini-cli"]);
    expect(r.agents[0]).toMatchObject({ answer: "depends", basis: "documented" });
    expect(r.agents[0]!.detail).toMatch(/only when you type \/git:commit, once you trust the folder/);
    expect((await ask(cwd, "gemini-cli", "pkg/.gemini/commands/a.toml")).answer).toBe("no");
    expect((await ask(cwd, "gemini-cli", ".gemini/commands/git/commit.toml", "--from", "pkg")).answer).toBe("no");
    expect((await ask(cwd, "gemini-cli", ".gemini/commands/b.md")).answer).toBe("no");
    const other = await report(cwd, ".gemini/commands/git/commit.toml", "--tool", "claude-code");
    expect(other.agents).toEqual([]);
    expect(other.headline).toMatch(/Gemini CLI command/);
    expect((await cli(cwd, ["why", ".gemini/commands/git/commit.toml"])).out).toMatch(/Gemini CLI +Depends/);
  });
});

describe("Cursor", () => {
  test("globs without a slash match at the root only", async () => {
    const rule = (g: string): string => `---\nglobs: ${g}\n---\n${AG}`;
    for (const g of ["*.ts", "*.{ts,tsx}", "x.ts"]) {
      const cwd = repo({ ".cursor/rules/a.mdc": rule(g), ...NESTED });
      expect(await ask(cwd, "cursor", ".cursor/rules/a.mdc"), g).toMatchObject({ answer: "not-now", matches: 0 });
      expect((await loads(cwd, "cursor")).steps[0], g).toMatchObject({ matches: 0 });
      // Lint says the same, as a note: it's from the docs only.
      expect(JSON.parse((await cli(cwd, ["lint", "--format", "json"])).out).findings.filter((f: { ruleId: string }) => f.ruleId === "path-rule-matches-nothing"), g).toMatchObject([{ severity: "note" }]);
    }
    expect(await ask(repo({ ".cursor/rules/a.mdc": rule("*.ts"), "x.ts": "", ...NESTED }), "cursor", ".cursor/rules/a.mdc")).toMatchObject({ answer: "later", matches: 1 });
    expect(await ask(repo({ ".cursor/rules/a.mdc": rule("**/*.ts"), ...NESTED }), "cursor", ".cursor/rules/a.mdc")).toMatchObject({ answer: "later", matches: 2 });
    expect(await ask(repo({ ".cursor/rules/a.mdc": rule("**"), "pkg/x.ts": "" }), "cursor", ".cursor/rules/a.mdc")).toMatchObject({ answer: "later" });
  });
});

describe("a file that isn't on a vendor's complete list", () => {
  test.each([[".github/prompts/x.prompt.md"], [".github/agents/x.agent.md"], [".claude/commands/x.md"], [".claude/agents/x.md"]])("%s: no for Codex and Gemini CLI, with what they do read", async (f) => {
    const cwd = repo({ [f]: "---\nname: x\ndescription: d\n---\nx\n" });
    const codex = await ask(cwd, "codex", f);
    expect(codex).toMatchObject({ answer: "no", basis: "documented" });
    expect(codex.detail).toMatch(/AGENTS\.md.*\.agents\/skills/);
    const gemini = await ask(cwd, "gemini-cli", f);
    expect(gemini).toMatchObject({ answer: "no", basis: "documented" });
    expect(gemini.detail).toMatch(/GEMINI\.md.*\.gemini/);
  });
  test("Cursor's list isn't complete, so it stays can't tell", async () => {
    for (const f of ["GEMINI.md", ".github/copilot-instructions.md", ".claude/commands/x.md"]) expect((await ask(repo({ [f]: AG }), "cursor", f)).answer, f).toBe("unknown");
  });
  test("Codex inside VS Code also reads .github/skills", async () => {
    const r = await ask(repo({ ".github/skills/s/SKILL.md": skill("s") }), "codex", ".github/skills/s/SKILL.md");
    expect(r.answer).toBe("depends");
    expect(r.detail).toContain("VS Code");
  });
});

describe("why, loads, budget and load_plan agree", () => {
  const files = {
    "AGENTS.md": "@docs/a.md\nRoot rules.\n", "CLAUDE.md": "Claude rules.\n", "GEMINI.md": "Gemini rules.\n", "docs/a.md": AG, ".gemini/GEMINI.md": "Inner.\n", ".github/copilot-instructions.md": "Repo.\n",
    ".claude/rules/a.md": "Always.\n", ".claude/rules/b.md": '---\npaths: "**/*.ts"\n---\nTS.\n', ".github/instructions/c.instructions.md": '---\napplyTo: "*.ts"\n---\nTS root.\n',
    ".cursor/rules/d.mdc": "---\nglobs: \"*.ts\"\n---\nTS.\n", "pkg/CLAUDE.md": "Pkg.\n", "pkg/GEMINI.md": "Pkg gemini.\n", "pkg/.claude/rules/e.md": "Pkg rule.\n", "pkg/.github/copilot-instructions.md": "Pkg repo.\n", ...NESTED,
  };
  test.each([["", "copilot"], ["pkg", "copilot"], ["pkg/deep", "copilot"], ["", "gemini-cli"], ["pkg", "gemini-cli"], ["", "cursor"], ["pkg", "cursor"]])("started in %j, %s", async (from, tool) => {
    const cwd = repo(files);
    const p = await loads(cwd, tool, from || ".");
    expect(p.steps.length).toBeGreaterThan(0);
    for (const s of p.steps) {
      // Copilot's table of scoped files is a line of the plan, not a file to ask about.
      if (s.kind === "listing") continue;
      const v = await ask(cwd, tool, s.path, ...(from ? ["--from", from] : []));
      const want = s.trigger === "launch" ? ["yes"] : s.trigger === "on-match" ? ["later", "not-now"] : ["later"];
      expect(want, `${s.path}: ${v.detail}`).toContain(v.answer);
    }
    for (const s of p.skipped) expect((await ask(cwd, tool, s.path, ...(from ? ["--from", from] : []))).answer, s.path).toBe("no");
    const c = await connect([cwd]);
    try {
      const j = (await c.call("load_plan", { tool, ...(from ? { cwd: from } : {}) })).structured as unknown as Loads;
      expect(j.tools[0]!.totals).toEqual(p.totals);
      if (!from) {
        const b = (await c.call("context_budget", {})).structured as { tools: Array<{ tool: string; tokens: number }> };
        expect(b.tools.find((t) => t.tool === tool)!.tokens).toBe(p.totals.launchTokens);
      }
    } finally {
      await c.close();
    }
  });
});

describe("AGENTS.md and CLAUDE.md: no fix that loses text", () => {
  test("different text: the import, Copilot's double load, and nothing about a symlink", async () => {
    const cwd = repo({ "AGENTS.md": AG, "CLAUDE.md": "Prefer small pull requests.\n" });
    const r = await report(cwd, "AGENTS.md");
    expect(r.fix).toBe("if Claude should follow it too, add the line @AGENTS.md to CLAUDE.md. Copilot CLI reads both files, so with the import it loads AGENTS.md twice");
    const f = (JSON.parse((await cli(cwd, ["lint", "--format", "json"])).out) as { findings: Array<{ ruleId: string; message: string }> }).findings.find((x) => x.ruleId === "agents-md-shadowed")!;
    expect(f.message).toMatch(/loads AGENTS\.md twice \(github\/copilot-cli issue 5762\)$/);
    expect(f.message).not.toMatch(/symlink/);
  });
  test("the same text: a symlink is safe, and an import isn't needed", async () => {
    const r = await report(repo({ "AGENTS.md": AG, "CLAUDE.md": `${AG}\n` }), "AGENTS.md");
    expect(r.fix).toMatch(/symlink/);
    expect(r.fix).not.toMatch(/@AGENTS\.md/);
  });
  test("CLAUDE.md already has all of AGENTS.md: no fix, and the reason", async () => {
    const r = await report(repo({ "AGENTS.md": `# Rules\n\n${AG}`, "CLAUDE.md": `# Rules\n\n${AG}\nPrefer small pull requests.\nKeep the changelog current.\n` }), "AGENTS.md");
    expect(r.fix).toBeNull();
    expect(r.notes.join(" ")).toMatch(/CLAUDE\.md already has every line of AGENTS\.md/);
  });
  test("lines that are only in an HTML comment of CLAUDE.md don't count as there", async () => {
    expect((await report(repo({ "AGENTS.md": AG, "CLAUDE.md": `Mine.\n\n<!--\n${AG}-->\n` }), "AGENTS.md")).fix).toMatch(/add the line @AGENTS\.md/);
  });
});

describe("a skill in another agent's folder: a link, and only when it's safe", () => {
  const CL = ".claude/skills/s/SKILL.md";
  const fixOf = async (files: Record<string, string>, f = CL): Promise<{ fix: string | null; notes: string }> => {
    const r = await report(repo(files), f);
    return { fix: r.fix, notes: r.notes.join(" ") };
  };
  test("a link, never a copy", async () => {
    expect((await fixOf({ [CL]: skill("s", "", "Read ../shared.md\n") })).fix).toBe("for Codex, make .agents/skills/s a symlink to .claude/skills/s");
    expect((await fixOf({ ".agents/skills/s/SKILL.md": skill("s") }, ".agents/skills/s/SKILL.md")).fix).toBe("for Claude Code, make .claude/skills/s a symlink to .agents/skills/s");
  });
  test.each([["disable-model-invocation: true"], ["context: fork"], ["hooks:\n  PreToolUse: []"]])("not for Codex with %s, which it ignores", async (field) => {
    const r = await fixOf({ [CL]: skill("s", `${field}\n`) });
    expect(r.fix).toBeNull();
    expect(r.notes).toMatch(new RegExp(`Codex ignores ${field.split(":")[0]}`));
  });
  test("disable-model-invocation is fine when agents/openai.yaml says the same to Codex", async () => {
    expect((await fixOf({ [CL]: skill("s", "disable-model-invocation: true\n"), ".claude/skills/s/agents/openai.yaml": "policy:\n  allow_implicit_invocation: false\n" })).fix).toMatch(/symlink/);
  });
  test("not for Claude Code when only agents/openai.yaml keeps the skill manual", async () => {
    const r = await fixOf({ ".agents/skills/s/SKILL.md": skill("s"), ".agents/skills/s/agents/openai.yaml": "policy:\n  allow_implicit_invocation: false\n" }, ".agents/skills/s/SKILL.md");
    expect(r.fix).toBeNull();
    expect(r.notes).toMatch(/Claude Code doesn't read agents\/openai\.yaml/);
  });
  test("not for Claude Code when it would start to act on allowed-tools or hooks", async () => {
    const r = await fixOf({ ".agents/skills/s/SKILL.md": skill("s", "allowed-tools: Bash\n") }, ".agents/skills/s/SKILL.md");
    expect(r.fix).toBeNull();
    expect(r.notes).toMatch(/allowed-tools/);
  });
  test("a byte order mark: Codex sees no frontmatter, so no fix, and a no where it looks", async () => {
    const r = await fixOf({ [CL]: `﻿${skill("s")}` });
    expect(r.fix).toBeNull();
    expect(r.notes).toMatch(/byte order mark/);
    const row = await ask(repo({ ".agents/skills/s/SKILL.md": `﻿${skill("s")}` }), "codex", ".agents/skills/s/SKILL.md");
    expect(row.answer).toBe("no");
    expect(row.detail).toMatch(/byte order mark/);
  });
  test("no description: Codex wouldn't load the link either", async () => {
    const r = await fixOf({ [CL]: "---\nname: s\n---\nx\n" });
    expect(r.fix ?? "").not.toMatch(/symlink/);
  });
  test("paths: Codex would offer it everywhere, and the fix says so", async () => {
    expect((await fixOf({ [CL]: skill("s", "paths: src/**\n"), "src/a.ts": "" })).fix).toMatch(/symlink.*Codex ignores its paths/);
  });
  test("an ignored folder: the fix only helps this checkout", async () => {
    expect((await fixOf({ [CL]: skill("s"), ".gitignore": ".agents/\n" })).fix).toMatch(/Git ignores \.agents\/skills\/s, so this only helps this checkout/);
    expect((await fixOf({ [CL]: skill("s"), ".gitignore": ".claude/\n" })).fix).toMatch(/Git ignores \.claude\/skills\/s, so this only helps this checkout/);
    expect((await fixOf({ [CL]: skill("s"), ".gitignore": "dist/\n" })).fix).not.toMatch(/checkout/);
  });
});

describe("found while trying to break it", () => {
  test("a nested copilot-instructions.md is Copilot's alone", async () => {
    const r = await report(repo({ "pkg/.github/copilot-instructions.md": "# P\n" }), "pkg/.github/copilot-instructions.md");
    for (const t of ["claude-code", "codex", "gemini-cli"]) expect(r.agents.find((a) => a.tool === t)!.answer, t).toBe("no");
  });
  test("no advice to move a loose skill whose text has paths that start with ../", async () => {
    const cwd = repo({ ".claude/skills/a.md": "---\nname: a\ndescription: d\n---\nSee ../../docs/x.md\n", ".claude/skills/b.md": "---\nname: b\ndescription: d\n---\nx\n" });
    const a = await report(cwd, ".claude/skills/a.md");
    expect(a.fix).toBeNull();
    expect(a.notes.join(" ")).toContain("would break the paths");
    expect((await report(cwd, ".claude/skills/b.md")).fix).toContain(".claude/skills/b/SKILL.md");
  });
});

describe("after the third pass", () => {
  test("Copilot: what the runs of Copilot CLI 1.0.129 covered is tested, in why, loads and budget", async () => {
    const cwd = repo({ "CLAUDE.md": "# C\n\n@docs/a.md\n", "docs/a.md": "A.\n", "GEMINI.md": "# G\n", "AGENTS.md": AG, ".claude/rules/r.md": "R.\n", ".claude/rules/p.md": "---\npaths: \"**/*.md\"\n---\nP.\n", ".github/copilot-instructions.md": "# I\n" });
    const steps = (await loads(cwd, "copilot")).steps;
    const b = JSON.parse((await cli(cwd, ["budget", "--format", "json"])).out) as { tools: Array<{ tool: string; entries: Array<{ path: string; note?: string }> }> };
    const entries = b.tools.find((t) => t.tool === "copilot")!.entries;
    for (const f of ["CLAUDE.md", "GEMINI.md", ".claude/rules/r.md", ".claude/rules/p.md", "docs/a.md", "AGENTS.md", ".github/copilot-instructions.md"]) {
      expect((await ask(cwd, "copilot", f)).basis, f).toBe("tested");
      expect(steps.find((s) => s.path === f)!.basis, f).toBe("canary");
      if (!f.endsWith("p.md")) expect(entries.find((e) => e.path === f)!.note!.endsWith("(assumed)"), f).toBe(false);
    }
    expect((await cli(cwd, ["why", ".claude/rules/r.md", "--tool", "copilot"])).out).not.toContain("(assumed)");
  });
  test("Cursor: a glob without a slash is root only per Cursor's docs, and the answer says whose word that is", async () => {
    const cwd = repo({ ".cursor/rules/py.mdc": "---\nglobs: \"*.py\"\n---\nx\n", ".cursor/rules/deep.mdc": "---\nglobs: \"**/*.py\"\n---\nx\n", "src/app.py": "" });
    const r = await report(cwd, ".cursor/rules/py.mdc", "--tool", "cursor");
    expect(r.headline).toMatch(/No file matches \*\.py right now.*[Pp]er Cursor's docs/);
    expect(r.agents.find((a) => a.tool === "cursor")!.detail).toContain("in the root folder only, per Cursor's docs");
    expect((await ask(cwd, "cursor", ".cursor/rules/deep.mdc")).detail).not.toContain("root folder only");
    expect((await loads(cwd, "cursor")).steps.find((s) => s.path.endsWith("py.mdc"))!.note).toContain("per Cursor's docs");
  });
  test.each([["libs/sub"], ["vendor/x"], ["third_party/x"], ["templates/app"], ["packages/create-app/template"], ["examples/a"], ["test/fixtures/a"], ["node/testdata"]])("no CLAUDE.md is suggested in %s", async (d) => {
    const cwd = repo({ "CLAUDE.md": "# C\n", [`${d}/AGENTS.md`]: AG, "pkg/AGENTS.md": AG, ".gitmodules": "[submodule \"s\"]\n\tpath = libs/sub\n\turl = https://example.com/s.git\n" });
    const r = await report(cwd, `${d}/AGENTS.md`);
    expect(r.fix).toBeNull();
    expect(r.notes.join(" ")).toContain("No fix to suggest");
    expect((await report(cwd, "pkg/AGENTS.md")).fix).toContain("add pkg/CLAUDE.md");
  });
  test("a CLAUDE.md git ignores only helps this checkout", async () => {
    const cwd = repo({ "CLAUDE.md": "# C\n", "pkg/AGENTS.md": AG, ".gitignore": "pkg/CLAUDE.md\n" });
    expect((await report(cwd, "pkg/AGENTS.md")).fix).toMatch(/Git ignores pkg\/CLAUDE\.md, so this only helps this checkout/);
  });
  test("moving a nested skill: not with scripts asitis doesn't read, or a path out of the folder in any of its text", async () => {
    const nest = ".claude/skills/team/deploy";
    const at = async (extra: Record<string, string>): Promise<Report> => report(repo({ [`${nest}/SKILL.md`]: skill("deploy"), ...extra }), `${nest}/SKILL.md`);
    expect((await at({})).fix).toContain("move the folder");
    expect((await at({ [`${nest}/ref.md`]: "Plain.\n" })).fix).toContain("move the folder");
    for (const [f, body] of [["scripts/run.sh", ". ../../common/lib.sh\n"], ["ref.md", "See ../../common/x.md\n"], ["scripts/a.py", "print(1)\n"]] as const) {
      const r = await at({ [`${nest}/${f}`]: body });
      expect(r.fix, f).toBeNull();
      expect(r.notes.join(" "), f).toContain(f);
    }
  });
});
