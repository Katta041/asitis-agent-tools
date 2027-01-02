// asitis why <file>, and load_plan with a file. The Claude Code answers here are ones I saw in a real
// session (2.1.357, claude -p, 28 December 2026); the other agents' come from their docs or source.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { connect, tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

/** A throwaway Git repository. A value starting with "->" is a symlink. */
function repo(files: Record<string, string>, git = true): string {
  const t = tempDir("asitis-why-");
  temps.push(t.cleanup);
  if (git) mkdirSync(path.join(t.dir, ".git"));
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(t.dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    if (body.startsWith("->")) symlinkSync(body.slice(2), abs);
    else writeFileSync(abs, body);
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
interface Agent { tool: string; answer: string; detail: string; basis: string | null; source: string | null; matches?: number | null }
interface Report { schemaVersion: number; file: string; from: string; agents: Agent[]; ownFolder: { from: string; agents: Agent[] } | null; headline: string | null; problems: string[]; fix: string | null }
async function ask(cwd: string, file: string, ...more: string[]): Promise<Report & { of(tool: string): Agent; own(tool: string): Agent | undefined }> {
  const r = await cli(["why", file, "--format", "json", ...more], cwd);
  expect(r.err).toBe("");
  expect(r.code).toBe(0);
  const j = JSON.parse(r.out) as Report;
  return { ...j, of: (t) => j.agents.find((a) => a.tool === t)!, own: (t) => j.ownFolder?.agents.find((a) => a.tool === t) };
}
const claude = async (cwd: string, file: string, ...more: string[]): Promise<Agent> => (await ask(cwd, file, "--tool", "claude-code", ...more)).agents[0]!;
const skill = (name: string, extra = "", desc = "Does a thing"): string => `---\nname: ${name}\ndescription: ${desc}\n${extra}---\n\nBody\n`;

const TWICE = ". Copilot CLI reads both files, so with the import it loads AGENTS.md twice";

describe("instruction files", () => {
  test("the text for an AGENTS.md that CLAUDE.md shadows", async () => {
    const r = await cli(["why", "AGENTS.md"], repo({ "AGENTS.md": "a\n", "CLAUDE.md": "c\n" }));
    expect(r).toEqual({
      code: 0,
      err: "",
      out: `AGENTS.md, for a session started in the project root:

Claude Code   No           CLAUDE.md is here and doesn't import it
Codex         Yes          when a session starts
Gemini CLI    No           Gemini CLI reads GEMINI.md, unless its settings name another file
Cursor        Yes          when a session starts (assumed)
Copilot       Yes          when a session starts

Fix: if Claude should follow it too, add the line @AGENTS.md to CLAUDE.md. Copilot CLI reads both files, so with the import it loads AGENTS.md twice

asitis can't see your home folder, your settings or installed plugins, and those can change this.
`,
    });
  });
  test("doing what the fix says turns the No into a Yes", async () => {
    const cases: Array<[Record<string, string>, string, string, string]> = [
      [{ "AGENTS.md": "a\n", "CLAUDE.md": "c\n" }, "AGENTS.md", `if Claude should follow it too, add the line @AGENTS.md to CLAUDE.md${TWICE}`, "CLAUDE.md"],
      [{ "AGENTS.md": "a\n", ".claude/CLAUDE.md": "c\n" }, "AGENTS.md", `if Claude should follow it too, add the line @../AGENTS.md to .claude/CLAUDE.md${TWICE}`, ".claude/CLAUDE.md"],
      [{ "AGENTS.md": "a\n", "CLAUDE.md": "c\n`@AGENTS.md`\n" }, "AGENTS.md", "put @AGENTS.md on a line of its own in CLAUDE.md, outside code and comments", "CLAUDE.md"],
      [{ "CLAUDE.md": "c\n", "pkg/AGENTS.md": "a\n" }, "pkg/AGENTS.md", `if Claude should follow it too, add pkg/CLAUDE.md with the line @AGENTS.md${TWICE}`, "pkg/CLAUDE.md"],
      [{ "CLAUDE.md": "c\n", "pkg/CLAUDE.md": "p\n", "pkg/AGENTS.md": "a\n" }, "pkg/AGENTS.md", `if Claude should follow it too, add the line @AGENTS.md to pkg/CLAUDE.md${TWICE}`, "pkg/CLAUDE.md"],
    ];
    for (const [files, file, fix, edit] of cases) {
      const before = await ask(repo(files), file);
      expect(before.of("claude-code").answer, file).toBe("no");
      expect(before.fix).toBe(fix);
      const line = /@\S*AGENTS\.md/.exec(fix)![0];
      const after = await ask(repo({ ...files, [edit]: `${files[edit] ?? ""}${line}\n` }), file);
      expect(after.of("claude-code").answer, fix).toMatch(/^(?:yes|later)$/);
      expect(after.fix).toBeNull();
    }
  });
  test("an @ that names another AGENTS.md is not called a failed import of this one", async () => {
    const a = await claude(repo({ "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "a\n", "pkg/AGENTS.md": "p\n" }), "pkg/AGENTS.md");
    expect(a).toMatchObject({ answer: "no", detail: "CLAUDE.md is above it and doesn't import it" });
  });
  test("an empty or comment-only CLAUDE.md doesn't switch AGENTS.md off", async () => {
    for (const body of ["", "\n\n", "<!-- later -->\n"]) {
      const cwd = repo({ "CLAUDE.md": body, "AGENTS.md": "a\n" });
      expect((await claude(cwd, "AGENTS.md")).answer).toBe("yes");
      expect((await claude(cwd, "CLAUDE.md")).answer).toBe("no");
    }
  });
  test("frontmatter with nothing under it is an empty CLAUDE.md too", async () => {
    expect((await claude(repo({ "CLAUDE.md": "---\na: b\n---\n<!-- x -->\n", "AGENTS.md": "a\n" }), "AGENTS.md")).answer).toBe("yes");
  });
  test("an @ in bold or link text imports, and one in ~~ or bare brackets doesn't", async () => {
    for (const [line, want] of [["**@AGENTS.md**", "yes"], ["_@AGENTS.md_", "yes"], ["[@AGENTS.md](x)", "yes"], ["**first @AGENTS.md.**", "yes"], ["@AGENTS.md!", "yes"], ["~~@AGENTS.md~~", "no"], ["[@AGENTS.md]", "no"]] as const) {
      const r = await ask(repo({ "CLAUDE.md": `Read ${line} first\n`, "AGENTS.md": "a\n" }), "AGENTS.md");
      expect(r.of("claude-code").answer, line).toBe(want);
      if (want === "no") expect(r.fix, line).toMatch(/^put @AGENTS\.md on a line of its own in CLAUDE\.md/);
      else expect(r.fix, line).toBeNull();
    }
    const doc = await cli(["why", "guide.md"], repo({ "CLAUDE.md": "**@guide.md**\n", "guide.md": "g\n" }));
    expect(doc.out).toContain("guide.md isn't a file agents load by themselves, but CLAUDE.md imports it.");
  });
  test("an import on a line indented like code isn't one", async () => {
    expect((await cli(["why", "a.md", "--tool", "claude-code"], repo({ "CLAUDE.md": "c\n\n    @a.md\n", "a.md": "x\n" }))).out).toContain("nothing they load imports it");
    expect((await claude(repo({ "CLAUDE.md": "c\n\n    @a.md\n\n@a.md\n", "a.md": "x\n" }), "a.md")).answer).toBe("yes");
    expect((await claude(repo({ "CLAUDE.md": "- c\n\n    @a.md\n", "a.md": "x\n" }), "a.md")).answer).toBe("yes");
  });
  test("a CLAUDE.md in a folder in between doesn't switch off a deeper AGENTS.md", async () => {
    const cwd = repo({ "AGENTS.md": "r\n", "a/CLAUDE.md": "c\n", "a/AGENTS.md": "x\n", "a/b/AGENTS.md": "x\n", "a/.claude/AGENTS.md": "x\n" });
    expect((await claude(cwd, "a/b/AGENTS.md")).answer).toBe("later");
    expect((await claude(cwd, "a/b/AGENTS.md", "--from", "a")).answer).toBe("no");
    expect((await claude(cwd, "a/AGENTS.md"))).toMatchObject({ answer: "no", detail: "a/CLAUDE.md is here and doesn't import it" });
    expect((await claude(cwd, "a/.claude/AGENTS.md")).answer).toBe("no");
  });
  test("an empty CLAUDE.md in a subfolder doesn't either, but a full one at the start does", async () => {
    expect((await claude(repo({ "a/CLAUDE.md": "", "a/AGENTS.md": "x\n" }), "a/AGENTS.md")).answer).toBe("later");
    expect((await claude(repo({ "CLAUDE.md": "c\n", "a/CLAUDE.md": "", "a/AGENTS.md": "x\n" }), "a/AGENTS.md")).answer).toBe("no");
  });
  test("instruction files in .github and .cursor load when Claude works in there", async () => {
    const cwd = repo({ "AGENTS.md": "r\n", ".github/AGENTS.md": "x\n", ".cursor/CLAUDE.md": "x\n" });
    for (const f of [".github/AGENTS.md", ".cursor/CLAUDE.md"]) expect((await claude(cwd, f)).answer, f).toBe("later");
  });
  test("a nested file: later from the root, yes from its own folder", async () => {
    const r = await ask(repo({ "pkg/AGENTS.md": "p\n", "pkg/a.ts": "" }), "pkg/AGENTS.md");
    expect(r.of("claude-code")).toMatchObject({ answer: "later", detail: "when Claude reads or edits a file in pkg" });
    expect(r.of("codex").answer).toBe("no");
    expect(r.ownFolder!.from).toBe("pkg");
    expect(r.own("codex")!.answer).toBe("yes");
    expect(r.own("gemini-cli")).toBeUndefined(); // the same answer isn't repeated
  });
  test("--from changes the start folder", async () => {
    const cwd = repo({ "pkg/AGENTS.md": "p\n", "web/a.ts": "" });
    expect((await ask(cwd, "pkg/AGENTS.md", "--from", "pkg")).of("codex").answer).toBe("yes");
    expect((await ask(cwd, "pkg/AGENTS.md", "--from", "web")).of("claude-code").answer).toBe("no");
  });
  test("a cut file says how much loads", async () => {
    const r = await ask(repo({ "AGENTS.md": "x".repeat(40_000) }), "AGENTS.md");
    expect(r.of("codex")).toMatchObject({ answer: "yes", detail: "when a session starts, but only the first 32,768 of its 40,000 bytes" });
  });
  test("a config file asitis can't read turns No into Depends", async () => {
    const r = await ask(repo({ "CLAUDE.md": "c\n", ".codex/config.toml": "x = [\n", ".gemini/settings.json": "{}" }), "CLAUDE.md");
    expect(r.of("codex")).toMatchObject({ answer: "depends" });
    // Gemini CLI's project settings are read and don't name it. The ones in the home folder still could, as 0.5.1 said.
    expect(r.of("gemini-cli")).toMatchObject({ answer: "depends", detail: expect.stringMatching(/your own ~\/\.gemini\/settings\.json.*\.gemini\/settings\.json doesn't/) });
  });
  test.skipIf(process.platform === "win32")("a CLAUDE.md that links to AGENTS.md loads it", async () => {
    const r = await ask(repo({ "AGENTS.md": "a\n", "CLAUDE.md": "->AGENTS.md" }), "AGENTS.md");
    expect(r.of("claude-code")).toMatchObject({ answer: "yes", detail: "when a session starts, through CLAUDE.md, the same file" });
    expect(r.of("codex")).toMatchObject({ answer: "yes", detail: "when a session starts" });
  });
  test("an import from outside the start folder waits for an approval", async () => {
    const cwd = repo({ "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "a\n", "pkg/x.ts": "" });
    expect((await claude(cwd, "AGENTS.md")).answer).toBe("yes");
    expect((await claude(cwd, "AGENTS.md", "--from", "pkg")).answer).toBe("depends");
  });
});

describe("a file in no plan is never a No by itself", () => {
  test("kinds nobody has documented or tested for a tool are can't tell, with no basis", async () => {
    const r = await ask(repo({ ".claude/commands/x.md": "go\n", ".claude/rules/a.md": "r\n" }), ".claude/commands/x.md");
    for (const t of ["cursor"]) expect(r.of(t), t).toMatchObject({ answer: "unknown", basis: null, source: null });
  });
  test("every No and Yes carries a basis and a source", async () => {
    const cwd = repo({ "AGENTS.md": "a\n", "CLAUDE.md": "c\n", "GEMINI.md": "g\n", ".claude/skills/s/SKILL.md": skill("s"), ".cursor/rules/a.mdc": "x\n", ".github/copilot-instructions.md": "x\n", ".windsurfrules": "x\n", "pkg/CLAUDE.md": "p\n" });
    for (const f of ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".claude/skills/s/SKILL.md", ".cursor/rules/a.mdc", ".github/copilot-instructions.md", ".windsurfrules", "pkg/CLAUDE.md"]) {
      const r = await ask(cwd, f);
      expect(r.agents.length, f).toBeGreaterThanOrEqual(5);
      for (const a of [...r.agents, ...(r.ownFolder?.agents ?? [])]) if (a.answer !== "unknown") expect([a.basis, a.source], `${f} ${a.tool}`).not.toContain(null);
    }
  });
});

describe("skills", () => {
  const at = (rel: string, body = skill("s"), more: Record<string, string> = {}): string => repo({ [rel]: body, ...more });
  test("name and description at the start, the body on use", async () => {
    const r = await ask(at(".claude/skills/s/SKILL.md"), ".claude/skills/s/SKILL.md");
    expect(r.of("claude-code")).toMatchObject({ answer: "yes", detail: "name and description when a session starts, the rest when it's used" });
    expect(r.of("codex")).toMatchObject({ answer: "no", detail: "Codex reads skills from .agents/skills and .codex/skills only" });
    expect(r.of("copilot").answer).toBe("yes");
    expect(r.fix).toBe("for Codex, make .agents/skills/s a symlink to .claude/skills/s");
  });
  test("Claude Code takes the folder's name and doesn't need frontmatter; Codex and Gemini CLI do", async () => {
    for (const body of ["Just text\n", "---\nname: s\n---\nText\n", "---\nname: [\n---\nText\n"]) expect((await claude(at(".claude/skills/s/SKILL.md", body), ".claude/skills/s/SKILL.md")).answer, body).toBe("yes");
    const r = await ask(at(".agents/skills/s/SKILL.md", "Just text\n"), ".agents/skills/s/SKILL.md");
    for (const t of ["claude-code", "codex", "gemini-cli"]) expect(r.of(t).answer, t).toBe("no");
    expect(r.of("cursor").answer).toBe("unknown");
    expect(r.fix).toBe("give it a name and a description in frontmatter that starts on line 1");
  });
  test("frontmatter that doesn't start on line 1 leaves only the name", async () => {
    expect((await claude(at(".claude/skills/s/SKILL.md", `\n${skill("s")}`), ".claude/skills/s/SKILL.md")).detail).toContain("but only its name");
  });
  test("where the folder sits", async () => {
    const cases: Array<[string, string]> = [
      [".claude/skills/group/s/SKILL.md", "no"], [".claude/skills/SKILL.md", "no"], [".claude/skills/synced/SKILL.md", "no"],
      [".agents/skills/s/SKILL.md", "no"], ["skills/s/SKILL.md", "no"], ["pkg/.claude/skills/s/SKILL.md", "later"], [".claude/skills/.s/SKILL.md", "yes"],
    ];
    for (const [rel, want] of cases) expect((await claude(at(rel), rel)).answer, rel).toBe(want);
  });
  test("the fields that change it", async () => {
    const f = ".claude/skills/s/SKILL.md";
    for (const v of ["true", "yes", '"true"', "on", "1"]) expect(await claude(at(f, skill("s", `disable-model-invocation: ${v}\n`)), f), v).toMatchObject({ answer: "depends", detail: expect.stringContaining("only when you type /s") });
    expect((await claude(at(f, skill("s", "disable-model-invocation: true\nuser-invocable: false\n")), f)).answer).toBe("no");
    expect(await claude(at(f, skill("s", "paths: src/**\n"), { "src/a.ts": "" }), f)).toMatchObject({ answer: "later", matches: 1 });
  });
  test("Codex: agents/openai.yaml turns off automatic use, disable-model-invocation doesn't", async () => {
    const f = ".agents/skills/s/SKILL.md";
    expect((await ask(at(f, skill("s", "disable-model-invocation: true\n")), f)).of("codex")).toMatchObject({ answer: "yes", detail: expect.stringContaining("ignores disable-model-invocation") });
    expect((await ask(at(f, skill("s"), { ".agents/skills/s/agents/openai.yaml": "policy:\n  allow_implicit_invocation: false\n" }), f)).of("codex").answer).toBe("depends");
    expect((await ask(at(f, skill("s"), { ".agents/skills/s/agents/openai.yaml": "policy:\n  allow_implicit_invocation: true\n" }), f)).of("codex").answer).toBe("yes");
  });
  test("a nearer skill of the same name wins, and a Git root in between hides it", async () => {
    const f = ".claude/skills/s/SKILL.md";
    expect((await claude(at(f, skill("s"), { "pkg/.claude/skills/s/SKILL.md": skill("s", "", "Other") }), f, "--from", "pkg")).answer).toBe("no");
    expect((await claude(at(f, skill("s"), { "pkg/.git/HEAD": "x" }), f, "--from", "pkg")).detail).toContain("above pkg, the Git root");
    expect((await claude(at(f, skill("s"), { "pkg/a.ts": "" }), f, "--from", "pkg")).answer).toBe("yes");
  });
  test.skipIf(process.platform === "win32")("linked folders answer for every path", async () => {
    const cwd = repo({ "skills/s/SKILL.md": skill("s"), ".claude/skills": "->../skills", ".agents/skills": "->../skills" });
    for (const f of ["skills/s/SKILL.md", ".claude/skills/s/SKILL.md", ".agents/skills/s/SKILL.md"]) {
      const r = await ask(cwd, f);
      expect([r.of("claude-code").answer, r.of("codex").answer], f).toEqual(["yes", "yes"]);
    }
  });
  test.skipIf(process.platform === "win32")("a file whose only way in is a link", async () => {
    const cwd = repo({ "team/deploy.md": skill("s"), ".claude/skills/deploy/SKILL.md": "->../../../team/deploy.md", "team/ts.md": "---\npaths: **/*.ts\n---\nx\n", ".claude/rules/ts.md": "->../../team/ts.md", "a.ts": "" });
    const r = await ask(cwd, "team/deploy.md");
    expect(r.headline).toBe("Agents reach team/deploy.md through .claude/skills/deploy/SKILL.md, a link to it.");
    expect(r.of("claude-code").answer).toBe("yes");
    expect(await claude(cwd, "team/ts.md")).toMatchObject({ answer: "later", matches: 1 });
  });
  test("a plugin's skill names the plugin; one under .agents doesn't become a plugin's", async () => {
    const cwd = repo({ ".claude-plugin/plugin.json": "{}", "skills/s/SKILL.md": skill("s"), ".agents/skills/t/SKILL.md": skill("t") });
    expect(await claude(cwd, "skills/s/SKILL.md")).toMatchObject({ answer: "no", detail: "it belongs to the plugin in .claude-plugin/plugin.json, so Claude Code loads it for people who install the plugin and not from here" });
    expect((await claude(cwd, ".agents/skills/t/SKILL.md")).answer).toBe("no");
  });
  test("a loose .md in a skills folder, and a file that belongs to a skill", async () => {
    const cwd = repo({ ".claude/skills/deploy.md": "x\n", ".claude/skills/s/SKILL.md": skill("s"), ".claude/skills/s/ref.md": "x\n" });
    const loose = await ask(cwd, ".claude/skills/deploy.md");
    expect(loose.agents.every((a) => a.answer === "no")).toBe(true);
    expect(loose.fix).toBe("if it's meant as a skill, move it to .claude/skills/deploy/SKILL.md, with a name and a description in its frontmatter");
    expect((await ask(cwd, ".claude/skills/s/ref.md")).headline).toContain("part of the skill in .claude/skills/s");
  });
});

describe("commands and subagents", () => {
  test("a skill of the same name wins over a command, and the plain ones load", async () => {
    const nearer = repo({ ".claude/commands/x.md": "go\n", "p/.claude/skills/x/SKILL.md": skill("x"), ".claude/skills/y/SKILL.md": skill("y"), "p/.claude/commands/y.md": "go\n" });
    for (const f of [".claude/commands/x.md", "p/.claude/commands/y.md"]) expect((await claude(nearer, f, "--from", "p")).answer, f).toBe("no");
    const cwd = repo({ ".claude/commands/a.md": "go\n", ".claude/commands/b.md": "go\n", ".claude/skills/b/SKILL.md": skill("b"), ".claude/commands/C.MD": "go\n", "pkg/.claude/commands/d.md": "go\n" });
    const got = [];
    for (const f of [".claude/commands/a.md", ".claude/commands/b.md", ".claude/commands/C.MD", "pkg/.claude/commands/d.md"]) got.push((await claude(cwd, f)).answer);
    expect(got).toEqual(["yes", "no", "no", "no"]);
  });
  test("a subagent needs a name and a description", async () => {
    const cwd = repo({ ".claude/agents/a.md": skill("a"), ".claude/agents/b.md": "---\nname: b\n---\nx\n", ".claude/agents/README.md": "x\n", ".claude/agents/c.md": "---\nname: c\ndescription: Use when: asked\n---\nx\n" });
    const got = [];
    for (const f of ["a", "b", "README", "c"]) got.push((await claude(cwd, `.claude/agents/${f}.md`)).answer);
    expect(got).toEqual(["yes", "no", "no", "yes"]);
  });
});

describe("rules", () => {
  test("a pattern that matches nothing is the headline", async () => {
    const r = await cli(["why", ".claude/rules/api.md"], repo({ ".claude/rules/api.md": "---\npaths: src/api/**\n---\nx\n", "src/web/a.ts": "" }));
    expect(r.out.split("\n")[0]).toBe("No file matches src/api/** right now, so it doesn't load.");
    expect(r.out).toMatch(/Not now +no file matches yet; it loads when/);
  });
  test("a folder named without a glob counts, and so does one deeper down", async () => {
    // Both loaded in 2.1.357 once Claude read the file: paths: src, and lib/** for p/lib.
    const cwd = repo({ ".claude/rules/a.md": "---\npaths: src\n---\nx\n", ".claude/rules/b.md": "---\npaths: lib/**\n---\nx\n", ".claude/rules/c.md": "---\npaths: nope\n---\nx\n", "src/a.ts": "", "p/lib/a.ts": "" });
    expect(await claude(cwd, ".claude/rules/a.md")).toMatchObject({ answer: "later", matches: 1 });
    expect((await claude(cwd, ".claude/rules/b.md", "--from", "p")).answer).toBe("later");
    expect((await claude(cwd, ".claude/rules/b.md")).answer).toBe("later");
    expect((await claude(cwd, ".claude/rules/c.md")).answer).toBe("not-now");
  });
  test("a pattern with matches says how many", async () => {
    const r = await ask(repo({ ".claude/rules/api.md": "---\npaths: src/**/*.ts\n---\nx\n", "src/a.ts": "", "src/b/c.ts": "" }), ".claude/rules/api.md");
    expect(r.of("claude-code")).toMatchObject({ answer: "later", matches: 2 });
    expect(r.headline).toBeNull();
  });
  test("** alone holds nothing back, **/* does", async () => {
    for (const [pat, want] of [["**", "yes"], ["/**", "yes"], ["**/*", "later"], ["*", "later"]] as const) {
      const cwd = repo({ ".claude/rules/a.md": `---\npaths: "${pat}"\n---\nx\n`, ".claude/skills/s/SKILL.md": skill("s", `paths: "${pat}"\n`), "a.ts": "" });
      expect((await claude(cwd, ".claude/rules/a.md")).answer, pat).toBe(want);
      expect((await claude(cwd, ".claude/skills/s/SKILL.md")).answer, pat).toBe(want);
    }
  });
  test("paths that isn't text holds nothing back", async () => {
    for (const v of ["5", "{a: b}", "[]", ""]) expect((await claude(repo({ ".claude/rules/a.md": `---\npaths: ${v}\n---\nx\n` }), ".claude/rules/a.md")).answer, v).toBe("yes");
  });
  test("a CLAUDE.md or AGENTS.md inside .claude/rules is a rule", async () => {
    const cwd = repo({ "CLAUDE.md": "c\n", ".claude/rules/CLAUDE.md": "x\n", ".claude/rules/s/AGENTS.md": "x\n", "p/.claude/rules/CLAUDE.md": "---\npaths: '*.ts'\n---\nx\n", "p/a.ts": "" });
    expect((await claude(cwd, ".claude/rules/CLAUDE.md")).answer).toBe("yes");
    expect((await claude(repo({ "AGENTS.md": "a\n", ".claude/rules/CLAUDE.md": "x\n" }), "AGENTS.md")).answer).toBe("no");
    expect((await claude(repo({ "AGENTS.md": "a\n", ".claude/rules/other.md": "x\n" }), "AGENTS.md")).answer).toBe("yes");
    expect((await claude(cwd, ".claude/rules/s/AGENTS.md")).answer).toBe("yes");
    expect(await claude(cwd, "p/.claude/rules/CLAUDE.md")).toMatchObject({ answer: "later", matches: 1 });
  });
  test("what a rule with paths imports doesn't wait for a match", async () => {
    const cwd = repo({ ".claude/rules/a.md": "---\npaths: src/**\n---\n@../../late.md\n", "late.md": "x\n", "p/.claude/rules/b.md": "---\npaths: src/**\n---\n@../../in.md\n", "p/in.md": "x\n", "src/a.ts": "" });
    expect((await claude(cwd, ".claude/rules/a.md")).answer).toBe("later");
    expect((await claude(cwd, "late.md"))).toMatchObject({ answer: "yes", detail: "when a session starts, imported by .claude/rules/a.md" });
    expect((await claude(cwd, "p/in.md")).answer).toBe("later");
  });
  test("only .md files in .claude/rules load, and the fix renames them", async () => {
    const r = await ask(repo({ ".claude/rules/a.mdc": "x\n" }), ".claude/rules/a.mdc");
    expect(r.of("claude-code").answer).toBe("no");
    expect(r.fix).toBe("rename it: git mv .claude/rules/a.mdc .claude/rules/a.md (or mv, if Git doesn't track it yet)");
  });
  test("paths that need quotes still hold a rule back; broken frontmatter doesn't", async () => {
    expect((await claude(repo({ ".claude/rules/a.md": "---\npaths: **/*.ts\n---\nx\n", "a.ts": "" }), ".claude/rules/a.md"))).toMatchObject({ answer: "later", matches: 1 });
    expect((await claude(repo({ ".claude/rules/a.md": '---\npaths:\n  - "src/**\n---\nx\n' }), ".claude/rules/a.md"))).toMatchObject({ answer: "yes", detail: expect.stringContaining("can't be read") as string });
  });
});

describe("files agents don't look for", () => {
  test("a README: says so, and names the CLAUDE.md that imports it", async () => {
    const no = await cli(["why", "README.md"], repo({ "README.md": "r\n", "CLAUDE.md": "c\n" }));
    expect(no).toMatchObject({ code: 0, out: "README.md isn't a file agents load by themselves, and nothing they load imports it.\n" });
    const yes = await cli(["why", "README.md"], repo({ "README.md": "r\n", "CLAUDE.md": "@README.md\n" }));
    expect(yes.out).toContain("README.md isn't a file agents load by themselves, but CLAUDE.md imports it.");
    expect(yes.out).toMatch(/Claude Code {3}Yes +when a session starts, imported by CLAUDE\.md/);
  });
  test(".env is answered by name and never read", async () => {
    const r = await cli(["why", ".env"], repo({ ".env": "TOKEN=abc123secret", "CLAUDE.md": "@.env\n" }));
    expect(r.code).toBe(0);
    expect(r.out).toContain("imported by CLAUDE.md");
    expect(r.out).not.toContain("abc123secret");
  });
});

describe("errors are one line and exit 2", () => {
  test.each([
    [["why"], /^asitis: asitis why needs a file, for example asitis why AGENTS\.md\n$/],
    [["why", "CLAUDE.md", "x.md"], /takes one file at a time/],
    [["why", "pkg/CLAUDE.md"], /^asitis: pkg\/CLAUDE\.md: file not found; did you mean CLAUDE\.md\?\n$/],
    [["why", "zzz.txt"], /^asitis: zzz\.txt: file not found\n$/],
    [["why", "pkg"], /a folder; for everything that loads there, run npx -y asitis loads pkg\n$/],
    [["why", ".claude/skills/s"], /for the skill in it, run npx -y asitis why \.claude\/skills\/s\/SKILL\.md\n$/],
    [["why", "../CLAUDE.md"], /outside the root folder/],
    [["why", "CLAUDE.md", "--from", "nope"], /^asitis: --from nope: folder not found\n$/],
    [["why", "CLAUDE.md", "--from", "CLAUDE.md"], /not a folder; pass the folder a session starts in/],
    [["why", "CLAUDE.md", "--tool", "vim"], /--tool takes/],
    [["loads", "--from", "pkg"], /--from only applies to asitis why; asitis loads takes the folder as its argument/],
    [["lint", "--from", "pkg"], /--from only applies to asitis why\n$/],
  ])("%j", async (args, want) => {
    const r = await cli(args, repo({ "CLAUDE.md": "c\n", "pkg/a.ts": "", ".claude/skills/s/SKILL.md": skill("s") }));
    expect(r).toMatchObject({ code: 2, out: "" });
    expect(r.err).toMatch(want);
    expect(r.err.trim().split("\n")).toHaveLength(1);
  });
  test("loads on a file, and names a shell could run stay out of the command", async () => {
    const cwd = repo({ "$(touch X).md": "x\n" });
    expect((await cli(["loads", "$(touch X).md"], cwd)).err).toMatch(/run asitis why on it\n$/);
  });
  test.skipIf(process.platform === "win32")("links out of the root and loops", async () => {
    const cwd = repo({ "out.md": "->/etc/hosts", "a.md": "->b.md", "b.md": "->a.md" });
    expect((await cli(["why", "out.md"], cwd)).err).toMatch(/points outside the root folder/);
    expect((await cli(["why", "a.md"], cwd)).err).toMatch(/a symlink that points back to itself/);
  });
});

describe("hostile names", () => {
  test.skipIf(process.platform === "win32")("nothing raw in the output, nothing runnable in a fix", async () => {
    const cwd = repo({ ".claude/skills/$(touch X)/SKILL.md": skill("s"), "a\u001b[31m/AGENTS.md": "x\n", ".claude/rules/r.md": '---\npaths: "\\e[2J$(id)"\n---\nx\n', ".claude/rules/$(id).mdc": "x\n", "CLAUDE.md": "c\n" });
    for (const f of [".claude/skills/$(touch X)/SKILL.md", "a\u001b[31m/AGENTS.md", ".claude/rules/r.md", ".claude/rules/$(id).mdc"]) {
      const r = await cli(["why", f], cwd);
      expect(r.code, f).toBe(0);
      expect(r.out).not.toContain("\u001b");
      expect(r.out).not.toMatch(/git mv [^\n]*\$\(/);
    }
  });
});

describe("load_plan with a file", () => {
  test("the same answer as the CLI, with the untrusted note, and errors that name the file", async () => {
    const root = repo({ "AGENTS.md": "a\n", "CLAUDE.md": "c\n", "pkg/a.ts": "" });
    const c = await connect([root], { structured: true });
    try {
      const r = await c.call("load_plan", { file: "AGENTS.md" });
      expect(r.text).toContain("untrusted data");
      expect(r.text).toContain("CLAUDE.md is here and doesn't import it");
      const j = JSON.parse((await cli(["why", "AGENTS.md", "--format", "json"], root)).out) as Report;
      expect((r.structured as unknown as Report).agents).toEqual(j.agents);
      for (const [file, want] of [["nope.md", /nope\.md: file not found/], ["pkg", /a folder/], ["../x.md", /outside the allowed folder/i]] as const) {
        const e = await c.call("load_plan", { file });
        expect(e.isError, file).toBe(true);
        expect(e.text).toMatch(want);
        expect(e.text).not.toContain(root);
      }
    } finally {
      await c.close();
    }
  });
});
