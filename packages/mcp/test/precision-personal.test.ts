// Precision fixes from hand-checking 217 findings on 16 small personal repos (stale-path is in
// refs.test.ts). Each false-positive pattern has a negative case and each kind of true finding kept
// has a positive one. Fixtures are synthetic, modelled on the real lines.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { vagueDescription } from "../src/checks/skill-triggers.js";
import { Deadline } from "../src/discover.js";
import type { Finding, Include } from "../src/findings.js";
import { readFrontmatter } from "../src/frontmatter.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { scanScript } from "../src/scan-script.js";
import { LineIndex } from "../src/text.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

function project(files: Record<string, string>): string {
  const t = tempDir("asitis-personal-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  return t.dir;
}

async function lint(root: string, include: Include[] = []): Promise<Finding[]> {
  const sandbox = await Sandbox.create([root]);
  const p = await lintProject(sandbox, { deadline: new Deadline(CAPS.callBudgetMs), include, maxFiles: CAPS.walkMaxFiles });
  return p.findings();
}
const of = (fs: Finding[], rule: string, sev?: Finding["severity"]): Finding[] => fs.filter((f) => f.ruleId === rule && (!sev || f.severity === sev));
const lines = (fs: Finding[], rule: string): Array<[string, number]> => of(fs, rule).map((f) => [f.path, f.line]);

describe("duplicate-rule", () => {
  test("a lead-in ending in a colon is not a rule, at any length", async () => {
    const intro = "Always apply these, do not look anything up first, just do them:";
    const body = ["# Design", "", "## Type", "", intro, "", "- Pick a display face", "", "## Color", "", intro, "", "- Pick one accent", ""].join("\n");
    expect(of(await lint(project({ "CLAUDE.md": body })), "duplicate-rule")).toEqual([]);
  });

  test("the same step under two sibling conditions is not reported", async () => {
    const body = [
      "# Archive",
      "",
      "1. **Check artifacts**",
      "",
      "   **If any artifacts are not done:**",
      "   - Show a warning listing the incomplete artifacts",
      "   - Ask the user to confirm before going on with the archive",
      "   - Go on if the user confirms",
      "",
      "2. **Check tasks**",
      "",
      "   **If incomplete tasks are found:**",
      "   - Show a warning with the count of open tasks",
      "   - Ask the user to confirm before going on with the archive",
      "   - Go on if the user confirms",
      "",
    ].join("\n");
    expect(of(await lint(project({ ".claude/commands/archive.md": body })), "duplicate-rule")).toEqual([]);
  });

  test("parallel sections laid out alike (one per backend) share sentences on purpose", async () => {
    const section = (name: string, extra: string): string[] => [
      `## ${name}`,
      "",
      "### Install",
      "",
      `Install ${name} first.`,
      "",
      "### Verify",
      "",
      `Run the ${name} version command.`,
      "",
      `### ${extra}`,
      "",
      "Both keys are optional and independent. When the model key is unset, the tool picks its own default.",
      "",
    ];
    const body = ["# Backends", "", ...section("Alpha", "Configure"), ...section("Beta", "How it is used")].join("\n");
    expect(of(await lint(project({ "docs/AGENTS.md": body, "AGENTS.md": "# A\n\nSee docs.\n" })), "duplicate-rule")).toEqual([]);
  });

  test("a fact repeated in an unrelated section, and a copied checklist, are still reported", async () => {
    const body = [
      "# Project",
      "",
      "## Architecture",
      "",
      "- Worktrees come from bare repos",
      "- Stale worktrees are removed automatically if they exist",
      "",
      "## Notes",
      "",
      "### Worktree management",
      "",
      "- Paths follow branch names",
      "- Stale worktrees are removed automatically if they exist",
      "",
      "**C) Autonomy check:**",
      "- [ ] The agent can answer \"What do I build?\" without guessing",
      "- [ ] The agent can answer \"Where do files go?\" without guessing",
      "",
      "### Readiness",
      "",
      "- [ ] The agent can answer \"What do I build?\" without guessing",
      "- [ ] The agent can answer \"Where do files go?\" without guessing",
      "",
    ].join("\n");
    expect(lines(await lint(project({ "CLAUDE.md": body })), "duplicate-rule")).toEqual([
      ["CLAUDE.md", 13],
      ["CLAUDE.md", 21],
      ["CLAUDE.md", 22],
    ]);
  });

  test("a short descriptive sentence shared by two paragraphs is not reported; a short instruction is", async () => {
    const body = ["# P", "", "## A", "", "Runs offline. It reads the cache first.", "", "## B", "", "Runs offline. It reads the network first.", "", "## C", "", "- Never force-push", "", "## D", "", "- Never force-push", ""].join("\n");
    expect(lines(await lint(project({ "CLAUDE.md": body })), "duplicate-rule")).toEqual([["CLAUDE.md", 17]]);
  });
});

describe("unknown-key", () => {
  const agent = (fm: string): string => `---\ndescription: Applies edits exactly as given.\n${fm}---\n\nApply the edits.\n`;
  test("a key that is already present is never suggested", async () => {
    const f = await lint(project({ ".claude/agents/a.md": agent("name: a\nmodel: sonnet\nmode: fast\n") }));
    expect(of(f, "unknown-key", "warning")).toEqual([]);
    expect(of(f, "unknown-key", "note").map((x) => x.message)).toEqual([expect.stringContaining('"mode" is not read by Claude Code subagents')]);
  });
  test("the typo warning stays when the real key is missing", async () => {
    const f = await lint(project({ ".claude/agents/a.md": agent("name: a\nmodell: sonnet\n") }));
    expect(of(f, "unknown-key", "warning").map((x) => x.message)).toEqual([expect.stringContaining('did you mean "model"')]);
  });
  test("OpenCode agent fields are another tool's format, not typos", async () => {
    const fm = "model: cheap\nmode: subagent\ntemperature: 0.0\ntools:\n  read: true\n  bash: false\npermission:\n  edit: allow\nallowed_tools: Read\n";
    const f = await lint(project({ ".claude/agents/a.md": agent(`name: a\n${fm}`) }));
    expect(of(f, "unknown-key", "warning")).toEqual([]);
    const notes = of(f, "unknown-key", "note").map((x) => x.message);
    expect(notes.filter((m) => m.includes("OpenCode agent field"))).toHaveLength(3);
    expect(notes.filter((m) => m.includes('"allowed_tools" is not read'))).toHaveLength(1);
    expect(of(f, "field-type")[0]!.message).toMatch(/OpenCode's format/);
  });
  test("mode without OpenCode values is not treated as OpenCode", async () => {
    const f = await lint(project({ ".claude/agents/a.md": agent("name: a\nmode: careful\n") }));
    expect(of(f, "unknown-key").map((x) => x.message)).toEqual([expect.stringContaining('did you mean "model"')]);
  });
  test("the same key in many files is one finding that names the others", async () => {
    const files: Record<string, string> = {};
    for (const n of ["a", "b", "c", "d", "e"]) files[`skills/${n}/SKILL.md`] = `---\nname: ${n}\ndescription: Does ${n}. Use when asked for ${n}.\nversion: 1.0.0\n---\n\nBody.\n`;
    files["skills/a/SKILL.md"] = files["skills/a/SKILL.md"]!.replace("version: 1.0.0\n", "version: 1.0.0\nsource: me\n");
    const f = of(await lint(project(files)), "unknown-key");
    expect(f.map((x) => [x.path, x.message.match(/"(\w+)"/)![1]])).toEqual([
      ["skills/a/SKILL.md", "version"],
      ["skills/a/SKILL.md", "source"],
    ]);
    expect(f[0]!.message).toMatch(/The same key is in 4 other files \(skills\/b\/SKILL\.md, skills\/c\/SKILL\.md, skills\/d\/SKILL\.md and 1 more\), listed here once$/);
    expect(f[1]!.message).not.toMatch(/same key/);
  });
});

describe("sec-skill-network", () => {
  const net = (text: string): string[] => scanScript(text, "script", { shell: false }).filter((h) => h.ruleId === "sec-skill-network").map((h) => h.message);
  test("nc inside a string escape is not netcat", () => {
    expect(net("expect(split('a\\nb\\nc')).toEqual(['a', 'b', 'c']);\nexpect(esc('a\\nb\\nc')).toBe('a<br>b<br>c');\n")).toEqual([]);
  });
  test("a real nc or curl call is still a network call", () => {
    expect(net("nc -z example.com 443\n")).toHaveLength(1);
    expect(net("const r = 'x'; curl('https://example.com/a')\n")).toHaveLength(1);
  });
  test("a SKILL.md at the repo root does not make the repo's tests skill code", async () => {
    const root = project({
      "SKILL.md": "---\nname: board\ndescription: Edits a markdown kanban board. Use when asked to move a card.\n---\n\nRun `scripts/move.sh`.\n",
      "tests/data/link.test.ts": "expect(split('a\\nb\\nc')).toEqual(['a']);\nfetch('https://example.com/');\n",
      "scripts/move.sh": "#!/bin/sh\ncurl -s https://example.com/board\n",
    });
    const f = await lint(root, ["skills"]);
    expect(of(f, "sec-skill-network").map((x) => x.path)).toEqual(["scripts/move.sh"]);
  });
});

describe("skill-description-vague", () => {
  test("a placeholder phrase named as something to detect is not placeholder text", () => {
    expect(vagueDescription("Detect and fix AI design anti-patterns (purple defaults, gradients, generic heroes, Lorem ipsum, heavy shadows). Use when reviewing UI.")).toBeNull();
    expect(vagueDescription('Finds leftover "replace this with a description" strings in skills.')).toBeNull();
  });
  test("real placeholder text still is", () => {
    expect(vagueDescription("Lorem ipsum dolor sit amet")).toEqual({ kind: "placeholder" });
    expect(vagueDescription("Lorem ipsum")).toEqual({ kind: "placeholder" });
    expect(vagueDescription("Replace this with a description of what the skill does")).toEqual({ kind: "placeholder" });
  });
});

describe("sec-safety-off in a skill's documentation pages", () => {
  const skillMd = "---\nname: guide\ndescription: Answers questions about the orchestrator from its docs.\n---\n\nRead the pages in `docs/` before answering.\n";
  const docs = [
    "# Backends",
    "",
    "## How it is used",
    "",
    "The orchestrator starts the agent in print mode:",
    "",
    "```bash",
    'agent --print --dangerously-skip-permissions "<prompt>"',
    "```",
    "",
    "Key flags:",
    "- `--dangerously-skip-permissions`: no approval prompts",
    "",
  ].join("\n");
  test("a code block or a flag list in docs/ is a note", async () => {
    const f = of(await lint(project({ ".claude/skills/guide/SKILL.md": skillMd, ".claude/skills/guide/docs/AGENTS.md": docs }), ["skills"]), "sec-safety-off");
    expect(f.map((x) => x.severity)).toEqual(["note"]);
    expect(f[0]!.message).toMatch(/code in a documentation page/);
  });
  test("an instruction in docs/, and the same block in a reference page, stay warnings", async () => {
    const run = "# Setup\n\n- Run `agent --dangerously-skip-permissions` for every task.\n";
    const a = of(await lint(project({ ".claude/skills/guide/SKILL.md": skillMd, ".claude/skills/guide/docs/run.md": run }), ["skills"]), "sec-safety-off");
    expect(a.map((x) => x.severity)).toEqual(["warning"]);
    const b = of(await lint(project({ ".claude/skills/guide/SKILL.md": skillMd, ".claude/skills/guide/references/run.md": docs }), ["skills"]), "sec-safety-off");
    expect(b.map((x) => x.severity)).toEqual(["warning"]);
  });
});

describe("frontmatter-yaml", () => {
  const fm = (text: string, kind: "skill" | "claude-agent" = "skill") => readFrontmatter(new LineIndex(text), kind);
  test("an unquoted ': ' in a skill value is a warning: Claude Code retries with it quoted", async () => {
    const root = project({ ".claude/skills/a/SKILL.md": "---\nname: a\ndescription: Reviews a PR. Use when: the user pastes a PR link.\n---\n\nBody.\n" });
    const f = of(await lint(root), "frontmatter-yaml");
    expect(f.map((x) => x.severity)).toEqual(["warning"]);
    expect(f[0]!.message).toMatch(/Claude Code still reads it/);
    expect(fm("---\nname: a\ndescription: Use when: asked.\n---\n").problems[0]).toMatchObject({ rule: "frontmatter-yaml", recovered: true });
  });
  test("YAML that stays broken after quoting is still an error; a subagent Claude Code reads is a note", async () => {
    const root = project({
      ".claude/skills/a/SKILL.md": "---\nname: a\ndescription: \"unclosed\n---\n\nBody.\n",
      ".claude/agents/b.md": "---\nname: b\ndescription: Reviews. Use when: asked.\n---\n\nBody.\n",
    });
    expect(of(await lint(root), "frontmatter-yaml").map((x) => [x.path, x.severity])).toEqual([
      [".claude/agents/b.md", "note"],
      [".claude/skills/a/SKILL.md", "error"],
    ]);
  });
});
