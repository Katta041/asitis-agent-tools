// Steering files no tool loads because of where they sit or how they're named (checks/unloaded.ts),
// and the spec rules activated with them. Each rule has a case that fires and the cases that must
// stay quiet. Fixtures are synthetic.

import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

function project(files: Record<string, string>, links: Record<string, string> = {}): string {
  const t = tempDir("asitis-unloaded-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  for (const [at, target] of Object.entries(links)) {
    mkdirSync(path.dirname(path.join(t.dir, at)), { recursive: true });
    const isDir = !path.extname(target);
    symlinkSync(target, path.join(t.dir, at), isDir ? (process.platform === "win32" ? "junction" : "dir") : "file");
  }
  return t.dir;
}

async function lintIn(root: string, targets?: string[]): Promise<Finding[]> {
  const sandbox = await Sandbox.create([root]);
  const p = await lintProject(sandbox, { include: [], deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles, ...(targets ? { targets } : {}) });
  return p.findings();
}
const lint = (files: Record<string, string>, links?: Record<string, string>): Promise<Finding[]> => lintIn(project(files, links));
const of = (fs: Finding[], rule: string): Finding[] => fs.filter((f) => f.ruleId === rule);
const paths = (fs: Finding[], rule: string): string[] => of(fs, rule).map((f) => f.path).sort();

const SKILL = "---\nname: good\ndescription: Use when reviewing a pull request.\n---\n\nReview the diff.\n";
const AGENTS = "# Project\n\n- Use pnpm for every install.\n";
// Windows needs admin or developer mode for file symlinks.
const fileLinks = process.platform === "win32" ? test.skip : test;

describe("skill-not-in-folder", () => {
  test("a loose .md in a skills folder is a warning that names the tool and the move", async () => {
    const fs = await lint({
      ".claude/skills/review.md": "---\nname: review\ndescription: Review code.\n---\n\nReview.\n",
      ".agents/skills/commit.md": "Commit carefully.\n",
      "AGENTS.md": AGENTS,
    });
    expect(paths(fs, "skill-not-in-folder")).toEqual([".agents/skills/commit.md", ".claude/skills/review.md"]);
    const claude = of(fs, "skill-not-in-folder").find((f) => f.path === ".claude/skills/review.md")!;
    expect(claude.severity).toBe("warning");
    expect(claude.message).toContain("Claude Code only loads skills from .claude/skills/<name>/SKILL.md");
    expect(claude.message).toContain("Move it to .claude/skills/review/SKILL.md");
    expect(of(fs, "skill-not-in-folder").find((f) => f.path === ".agents/skills/commit.md")!.message).toContain("Codex and VS Code only load skills from .agents/skills/<name>/SKILL.md, so they never load this file");
    expect(claude.message).toContain(".claude/commands/review.md");
    expect(claude.message).toContain("2.1.355");
    expect(of(fs, "skill-not-in-folder").find((f) => f.path === ".agents/skills/commit.md")!.message).toContain("Codex and VS Code");
  });

  test("Copilot CLI's .copilot/skills folder counts too", async () => {
    const fs = await lint({ ".copilot/skills/deploy.md": "Deploy steps.\n", ".copilot/skills/ship/skill.md": SKILL, "AGENTS.md": AGENTS });
    expect(paths(fs, "skill-not-in-folder")).toEqual([".copilot/skills/deploy.md"]);
    expect(of(fs, "skill-not-in-folder")[0]!.message).toContain("Copilot CLI only loads skills from .copilot/skills/<name>/SKILL.md");
    expect(paths(fs, "skill-filename-case")).toEqual([".copilot/skills/ship/skill.md"]);
  });

  test("quiet for skill folders, folder docs, a page another skill links to, and test folders", async () => {
    const fs = await lint({
      ".claude/skills/good/SKILL.md": `${SKILL}\nSee [shared rules](../shared-rules.md).\n`,
      ".claude/skills/shared-rules.md": "Shared.\n",
      ".claude/skills/README.md": "What lives here.\n",
      ".claude/skills/README.zh.md": "What lives here.\n",
      ".claude/skills/EMIL-SKILLS-README.md": "About Emil's skills.\n",
      ".claude/skills/CATALOG.md": "Every skill.\n",
      ".claude/skills/_template.md": "Copy me.\n",
      ".claude/skills/FOLLOW-UPS.md": "Later.\n",
      "tests/fixtures/.claude/skills/loose.md": "Fixture.\n",
      "docs/skills/loose.md": "A docs page.\n",
    });
    expect(of(fs, "skill-not-in-folder")).toEqual([]);
  });
});

describe("skill-filename-case", () => {
  test("skill.md in a skill folder is a warning with the git mv", async () => {
    const fs = await lint({ ".claude/skills/review/skill.md": SKILL, "plugins/x/skills/lint/Skill.md": SKILL });
    expect(paths(fs, "skill-filename-case")).toEqual([".claude/skills/review/skill.md", "plugins/x/skills/lint/Skill.md"]);
    const f = of(fs, "skill-filename-case")[0]!;
    expect(f.severity).toBe("warning");
    expect(f.message).toContain("git mv .claude/skills/review/skill.md .claude/skills/review/SKILL.md");
    expect(f.message).toContain("case-sensitive");
  });

  test("quiet for SKILL.md, a skill.md outside a skills folder, and fixtures", async () => {
    const fs = await lint({ ".claude/skills/ok/SKILL.md": SKILL, "docs/skill.md": "About skills.\n", "test/skills/x/skill.md": SKILL });
    expect(of(fs, "skill-filename-case")).toEqual([]);
  });
});

describe("mdc-outside-rules", () => {
  test("a .mdc inside .cursor but outside rules is a warning; elsewhere a note", async () => {
    const fs = await lint({
      ".cursor/index.mdc": "---\nalwaysApply: true\n---\n\nUse pnpm.\n",
      "docs/.cursor/rules.mdc": "---\nalwaysApply: true\n---\n\nUse pnpm.\n",
      ".agents/rules/schema.mdc": "---\nglobs: src/**\n---\n\nSchema rules.\n",
    });
    const by = Object.fromEntries(of(fs, "mdc-outside-rules").map((f) => [f.path, f]));
    expect(Object.keys(by).sort()).toEqual([".agents/rules/schema.mdc", ".cursor/index.mdc", "docs/.cursor/rules.mdc"]);
    expect(by[".cursor/index.mdc"]!.severity).toBe("warning");
    expect(by[".cursor/index.mdc"]!.message).toContain("Move it to .cursor/rules/index.mdc");
    expect(by["docs/.cursor/rules.mdc"]!.message).toContain("Move it to docs/.cursor/rules/rules.mdc");
    expect(by[".agents/rules/schema.mdc"]!.severity).toBe("note");
    expect(by[".agents/rules/schema.mdc"]!.message).toContain("if a script copies it there, ignore this note");
  });

  test("quiet in .cursor/rules (nested too), other tools' rule folders, fixtures, and for a copy already in .cursor/rules", async () => {
    const fs = await lint({
      ".cursor/rules/a.mdc": "---\nalwaysApply: true\n---\n\nA.\n",
      ".cursor/rules/team/b.mdc": "---\nalwaysApply: true\n---\n\nB.\n",
      "pkg/.cursor/rules/c.mdc": "---\nalwaysApply: true\n---\n\nC.\n",
      ".clinerules/d.mdc": "D.\n",
      "examples/e.mdc": "E.\n",
      ".cursor-plugin/rules/f.mdc": "F.\n",
      "adev/src/context/angular-20.mdc": "G.\n",
      "rules-src/a.mdc": "A source copy.\n",
      ".cursor/commands/build.mdc": "Build it.\n",
    });
    expect(of(fs, "mdc-outside-rules")).toEqual([]);
  });

  test("many in one folder give one finding with a count", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 6; i++) files[`.agents/rules/r${i}.mdc`] = "Rule.\n";
    const fs = await lint(files);
    expect(of(fs, "mdc-outside-rules")).toHaveLength(1);
    expect(of(fs, "mdc-outside-rules")[0]!.message).toContain("and 5 more .mdc files in .agents/rules");
  });

  test("quiet when .cursor/rules is a symlink to the folder", async () => {
    const fs = await lint({ ".agents/rules/a.mdc": "---\nalwaysApply: true\n---\n\nA.\n" }, { ".cursor/rules": "../.agents/rules" });
    expect(of(fs, "mdc-outside-rules")).toEqual([]);
  });
});

describe("instructions-suffix-missing and prompt-suffix-missing", () => {
  test(".github/instructions/x.md is a warning; .github/prompts/x.md is a note", async () => {
    const fs = await lint({
      ".github/instructions/pr-labels.md": "Label PRs.\n",
      ".github/instructions/ts.instructions.md": "---\napplyTo: \"**/*.ts\"\n---\n\nUse strict.\n",
      ".github/instructions/README.md": "Index.\n",
      ".github/prompts/release.md": "---\nagent: agent\ndescription: Release notes\n---\n\nWrite release notes.\n",
      ".github/prompts/ci-triage.md": "You are triaging a failed CI run. Read the log.\n",
      ".github/prompts/actions.md": "---\nname: triage\n---\n\nUsed by a workflow.\n",
      ".github/prompts/fix.prompt.md": "---\nagent: agent\n---\n\nFix it.\n",
      "src/a.ts": "export {};\n",
    });
    expect(paths(fs, "instructions-suffix-missing")).toEqual([".github/instructions/pr-labels.md"]);
    const w = of(fs, "instructions-suffix-missing")[0]!;
    expect(w.severity).toBe("warning");
    expect(w.message).toContain("git mv .github/instructions/pr-labels.md .github/instructions/pr-labels.instructions.md");
    expect(paths(fs, "prompt-suffix-missing")).toEqual([".github/prompts/release.md"]);
    expect(of(fs, "prompt-suffix-missing")[0]!.severity).toBe("note");
  });

  test("quiet for a page a loaded file links to, directly or through an index page", async () => {
    const fs = await lint({
      ".github/copilot-instructions.md": "# Repo\n\nAll workflow pages: [index](instructions/index.md).\n",
      ".github/instructions/index.md": "- [PR labels](pr-labels.md)\n",
      ".github/instructions/pr-labels.md": "Label PRs. See [fix-bug.md](fix-bug.md).\n",
      ".github/instructions/fix-bug.md": "Fix bugs.\n",
      ".github/instructions/orphan.md": "Nobody links here.\n",
    });
    expect(paths(fs, "instructions-suffix-missing")).toEqual([".github/instructions/orphan.md"]);
  });

  test("quiet for the same names outside the root .github folder", async () => {
    const fs = await lint({ "pkg/.github/instructions/x.md": "X.\n", "docs/prompts/x.md": "X.\n" });
    expect(of(fs, "instructions-suffix-missing")).toEqual([]);
    expect(of(fs, "prompt-suffix-missing")).toEqual([]);
  });
});

describe("steering-file-case", () => {
  test("agents.md and claude.md at the root are warnings with a rename", async () => {
    const fs = await lint({ "agents.md": AGENTS, ".claude/claude.md": AGENTS });
    expect(paths(fs, "steering-file-case")).toEqual([".claude/claude.md", "agents.md"]);
    const a = of(fs, "steering-file-case").find((f) => f.path === "agents.md")!;
    expect(a.severity).toBe("warning");
    expect(a.message).toContain("Codex looks for AGENTS.md by its exact name");
    expect(a.message).toContain("git mv agents.md AGENTS.md");
    const c = of(fs, "steering-file-case").find((f) => f.path === ".claude/claude.md")!;
    expect(c.message).toContain("2.1.355");
  });

  test("quiet for exact names and for a nested docs page called agents.md", async () => {
    const fs = await lint({ "AGENTS.md": AGENTS, "CLAUDE.md": AGENTS, "docs/agents.md": "About agents.\n", "GEMINI.md": AGENTS });
    expect(of(fs, "steering-file-case")).toEqual([]);
  });
});

describe("plugin-claude-md-ignored", () => {
  test("a CLAUDE.md at a nested plugin root is a warning; the repo root plugin is quiet", async () => {
    const fs = await lint({
      "plugins/foo/.claude-plugin/plugin.json": "{\"name\":\"foo\"}\n",
      "plugins/foo/CLAUDE.md": AGENTS,
      ".claude-plugin/plugin.json": "{\"name\":\"root\"}\n",
      "CLAUDE.md": AGENTS,
      "plugins/bar/CLAUDE.md": AGENTS,
    });
    expect(paths(fs, "plugin-claude-md-ignored")).toEqual(["plugins/foo/CLAUDE.md"]);
    const f = of(fs, "plugin-claude-md-ignored")[0]!;
    expect(f.severity).toBe("warning");
    expect(f.message).toContain("plugins/foo/skills/<name>/SKILL.md");
  });
});

describe("empty-instructions", () => {
  test("an empty AGENTS.md is a note saying Codex skips it", async () => {
    const fs = await lint({ "AGENTS.md": "\n  \n", "CLAUDE.md": "﻿", "GEMINI.md": AGENTS, "examples/app/AGENTS.md": "" });
    expect(paths(fs, "empty-instructions")).toEqual(["AGENTS.md", "CLAUDE.md"]);
    expect(of(fs, "empty-instructions").every((f) => f.severity === "note")).toBe(true);
    expect(of(fs, "empty-instructions").find((f) => f.path === "AGENTS.md")!.message).toContain("Codex skips an empty AGENTS.md");
  });
});

describe("cursor-legacy-deprecated", () => {
  test(".cursorrules is a note; a .cursorrules symlinked to AGENTS.md is quiet", async () => {
    expect(of(await lint({ ".cursorrules": "Use pnpm.\n" }), "cursor-legacy-deprecated").map((f) => f.severity)).toEqual(["note"]);
  });
  fileLinks("symlink to AGENTS.md is quiet", async () => {
    const fs = await lint({ "AGENTS.md": AGENTS }, { ".cursorrules": "AGENTS.md" });
    expect(of(fs, "cursor-legacy-deprecated")).toEqual([]);
  });
});

describe("prompt-mode-deprecated", () => {
  test("mode in a prompt file is a note on its line; with agent too it says to delete it", async () => {
    const fs = await lint({
      ".github/prompts/a.prompt.md": "---\ndescription: A\nmode: agent\n---\n\nDo A.\n",
      ".github/prompts/b.prompt.md": "---\nmode: ask\nagent: plan\n---\n\nDo B.\n",
      ".github/prompts/c.prompt.md": "---\nagent: ask\n---\n\nDo C.\n",
    });
    const by = Object.fromEntries(of(fs, "prompt-mode-deprecated").map((f) => [f.path, f]));
    expect(Object.keys(by).sort()).toEqual([".github/prompts/a.prompt.md", ".github/prompts/b.prompt.md"]);
    expect(by[".github/prompts/a.prompt.md"]!.line).toBe(3);
    expect(by[".github/prompts/a.prompt.md"]!.message).toContain('Rename mode to agent and keep the value, "agent"');
    expect(by[".github/prompts/b.prompt.md"]!.message).toContain("Delete the mode line");
  });
});

describe("chatmode-renamed", () => {
  test("a .chatmode.md file is a note with the move to .github/agents", async () => {
    const fs = await lint({
      ".github/chatmodes/study.chatmode.md": "---\ndescription: Study buddy\n---\n\nHelp me study.\n",
      ".github/agents/plan.agent.md": "---\ndescription: Plan\n---\n\nPlan.\n",
    });
    expect(paths(fs, "chatmode-renamed")).toEqual([".github/chatmodes/study.chatmode.md"]);
    expect(of(fs, "chatmode-renamed")[0]!.message).toContain("git mv .github/chatmodes/study.chatmode.md .github/agents/study.agent.md");
  });
});

describe("named files (pre-commit)", () => {
  test("a misplaced file named on the command line is still reported", async () => {
    const root = project({ ".claude/skills/review.md": "Review.\n", "agents.md": AGENTS });
    const fs = await lintIn(root, [path.join(root, ".claude/skills/review.md"), path.join(root, "agents.md")]);
    expect(paths(fs, "skill-not-in-folder")).toEqual([".claude/skills/review.md"]);
    expect(paths(fs, "steering-file-case")).toEqual(["agents.md"]);
  });
});
