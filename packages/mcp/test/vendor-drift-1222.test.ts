// Vendor doc changes found on 22 December 2026 (ops vendor recheck): Cursor is now Grok Build, with
// an Agents Window and a Terminal UI that read rules differently; Claude Code reads AGENTS.md on its
// own; new subagent fields; Devin's .devin/rules; Copilot's Local and Copilot harnesses. Each change
// has a case that must change and one that must stay as it was. Fixtures are synthetic.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { classify } from "../src/kinds.js";
import { CAPS } from "../src/limits.js";
import { defaultPlanTools, loadContext, plan, type LoadPlan, type ToolId } from "../src/load/index.js";
import { Sandbox } from "../src/paths.js";
import { lintProject } from "../src/project.js";
import { RULES } from "../src/rules/registry.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

function project(files: Record<string, string>, dirs: string[] = []): string {
  const t = tempDir("asitis-vendor1222-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  for (const d of dirs) mkdirSync(path.join(t.dir, d), { recursive: true });
  return t.dir;
}

async function lint(root: string): Promise<Finding[]> {
  const sandbox = await Sandbox.create([root]);
  const p = await lintProject(sandbox, { include: [], deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles });
  return p.findings();
}
const of = (fs: Finding[], rule: string): Finding[] => fs.filter((f) => f.ruleId === rule);
const ctxFor = async (dir: string) => loadContext(await Sandbox.create([dir]), new Deadline(CAPS.callBudgetMs));
async function planFor(root: string, cwd: string, tool: ToolId): Promise<LoadPlan> {
  return plan(await ctxFor(root), cwd, tool);
}
const counted = (p: LoadPlan): string[] => p.steps.filter((s) => s.trigger === "launch" && s.counted).map((s) => s.path);
const stepOf = (p: LoadPlan, file: string) => p.steps.find((s) => s.path === file);
const skippedOf = (p: LoadPlan, file: string) => p.skipped.find((s) => s.path === file);

describe("Grok Build (formerly Cursor): plain .md in .cursor/rules", () => {
  test("is a Terminal UI rule; a .md one folder deeper, which neither surface reads, is not", () => {
    expect(classify(".cursor/rules/style.md")).toMatchObject({ kind: "grok-rule", tools: ["grok-tui"], load: "every-session" });
    expect(classify(".grok/rules/style.md")).toMatchObject({ kind: "grok-rule", load: "every-session" });
    expect(classify("packages/web/.grok/rules/style.md")).toMatchObject({ kind: "grok-rule", load: "on-demand" });
    expect(classify(".cursor/rules/frontend/style.md").kind).toBe("markdown");
    expect(classify(".cursor/rules/style.mdc").kind).toBe("cursor-rule");
  });

  test("cursor-rule-md-ignored is a warning naming both surfaces and the stripped fields; .grok/rules is quiet", async () => {
    const root = project({
      ".cursor/rules/scoped.md": "---\nglobs: src/**/*.ts\nalwaysApply: false\n---\n- Use named exports\n",
      ".cursor/rules/plain.md": "- Use pnpm\n",
      ".grok/rules/style.md": "- Use pnpm\n",
    });
    const f = of(await lint(root), "cursor-rule-md-ignored");
    expect(f.map((x) => `${x.path}:${x.line} ${x.severity}`).sort()).toEqual([".cursor/rules/plain.md:1 warning", ".cursor/rules/scoped.md:2 warning"]);
    const scoped = f.find((x) => x.path.endsWith("scoped.md"))!;
    expect(scoped.message).toContain("Agents Window (formerly Cursor) ignores it");
    expect(scoped.message).toContain("Terminal UI loads it in full every session with globs, alwaysApply stripped");
    expect(f.find((x) => x.path.endsWith("plain.md"))!.message).not.toContain("stripped");
  });

  test("the registry entry is active, a warning, and cites the Grok Build rules page", () => {
    const r = RULES.get("cursor-rule-md-ignored")!;
    expect(r).toMatchObject({ status: "active", defaultSeverity: "warning", source: "https://docs.grok.com/build/agents-window/rules" });
    expect(r.why).toContain("Terminal UI loads that .md file in full every session");
  });
});

describe("Grok Build Agents Window (tool cursor)", () => {
  test("a root CLAUDE.md is always applied and counted; a nested one is read like a nested AGENTS.md", async () => {
    const root = project({ "CLAUDE.md": "# Root\n- Use pnpm\n", "AGENTS.md": "# Agents\n", "pkg/CLAUDE.md": "# Pkg\n", ".claude/CLAUDE.md": "# Dot\n", "CLAUDE.local.md": "# Mine\n" }, [".git"]);
    const p = await planFor(root, "", "cursor");
    expect(counted(p)).toEqual(["CLAUDE.md"]);
    expect(stepOf(p, "CLAUDE.md")).toMatchObject({ basis: "documented", source: "https://docs.grok.com/build/agents-window/help/customization/rules" });
    expect(stepOf(p, "pkg/CLAUDE.md")).toMatchObject({ trigger: "on-read", counted: false });
    // AGENTS.md is still listed but not counted; .claude/CLAUDE.md and CLAUDE.local.md are not Agents Window files.
    expect(stepOf(p, "AGENTS.md")).toMatchObject({ counted: false });
    expect(stepOf(p, ".claude/CLAUDE.md")).toBeUndefined();
    expect(stepOf(p, "CLAUDE.local.md")).toBeUndefined();
  });

  test("a plain .md in .cursor/rules is listed as not read; .mdc rules load as before", async () => {
    const root = project({ ".cursor/rules/a.md": "- x\n", ".cursor/rules/b.mdc": "---\nalwaysApply: true\n---\n- y\n" }, [".git"]);
    const p = await planFor(root, "", "cursor");
    expect(skippedOf(p, ".cursor/rules/a.md")?.reason).toContain("the Agents Window reads only .mdc rules there");
    expect(counted(p)).toEqual([".cursor/rules/b.mdc"]);
  });

  test("a nested always-apply rule is no longer marked documented: the changelog entry behind it is gone", async () => {
    const root = project({ "pkg/.cursor/rules/n.mdc": "---\nalwaysApply: true\n---\n- n\n" }, [".git"]);
    const p = await planFor(root, "", "cursor");
    expect(stepOf(p, "pkg/.cursor/rules/n.mdc")).toMatchObject({ trigger: "on-read", basis: "assumed" });
  });
});

describe("Grok Build Terminal UI (tool grok-tui)", () => {
  const files = {
    "AGENTS.md": "# Agents\n",
    "CLAUDE.md": "# Claude\n",
    "CLAUDE.local.md": "# Mine\n",
    ".claude/CLAUDE.md": "# Dot\n",
    ".claude/rules/ts.md": "---\npaths:\n  - \"**/*.ts\"\n---\n- TS rule\n",
    ".claude/rules/deep/x.md": "- deep\n",
    ".cursor/rules/plain.md": "---\nglobs: src/**\n---\n- plain\n",
    ".cursor/rules/always.mdc": "---\nalwaysApply: true\n---\n- always\n",
    ".cursor/rules/desc.mdc": "---\ndescription: API rules\n---\n- api\n",
    ".cursor/rules/manual.mdc": "---\nalwaysApply: false\n---\n- manual\n",
    ".cursor/rules/sub/nested.mdc": "---\nalwaysApply: true\n---\n- nested\n",
    ".grok/rules/own.md": "- own\n",
    "pkg/AGENT.md": "# Pkg agent\n",
    "pkg/deeper/AGENTS.md": "# Deeper\n",
    "other/AGENTS.md": "# Other\n",
  };

  test("loads instruction files and plain .md rules from the root down to the start folder, frontmatter stripped", async () => {
    const root = project(files, [".git"]);
    const p = await planFor(root, "pkg", "grok-tui");
    expect(counted(p)).toEqual(["AGENTS.md", "CLAUDE.md", ".grok/rules/own.md", ".claude/rules/ts.md", ".cursor/rules/always.mdc", ".cursor/rules/plain.md", "pkg/AGENT.md"]);
    expect(stepOf(p, ".claude/rules/ts.md")?.note).toContain("its frontmatter (paths) stripped, not applied");
    expect(stepOf(p, ".cursor/rules/plain.md")?.note).toContain("(globs) stripped");
    expect(stepOf(p, "CLAUDE.local.md")).toMatchObject({ trigger: "launch", counted: false });
    expect(stepOf(p, ".cursor/rules/desc.mdc")).toMatchObject({ trigger: "on-invoke", counted: false });
  });

  test("leaves out what the docs say it does not read", async () => {
    const root = project(files, [".git"]);
    const p = await planFor(root, "pkg", "grok-tui");
    expect(skippedOf(p, ".cursor/rules/manual.mdc")?.reason).toContain("does not load these");
    expect(skippedOf(p, ".cursor/rules/sub/")?.reason).toContain("does not search subfolders of .cursor/rules");
    expect(skippedOf(p, ".claude/rules/deep/")?.reason).toContain("does not search subfolders of .claude/rules");
    expect(skippedOf(p, "pkg/deeper/AGENTS.md")?.reason).toContain("below the start folder");
    expect(skippedOf(p, "other/AGENTS.md")?.reason).toContain("not the start folder or above it");
    expect(skippedOf(p, ".claude/CLAUDE.md")).toMatchObject({ basis: "assumed" });
    expect(p.steps.find((s) => s.path.includes("sub/nested.mdc"))).toBeUndefined();
  });

  test("is in the default tools only for a project with Cursor or Grok Build files", async () => {
    const plain = await ctxFor(project({ "AGENTS.md": "# A\n" }, [".git"]));
    expect(defaultPlanTools(plain)).not.toContain("grok-tui");
    for (const extra of [{ ".cursor/rules/a.mdc": "---\nalwaysApply: true\n---\nx\n" }, { ".grok/rules/a.md": "x\n" }, { ".cursorrules": "x\n" }]) {
      const ctx = await ctxFor(project({ "AGENTS.md": "# A\n", ...extra }, [".git"]));
      expect(defaultPlanTools(ctx), Object.keys(extra)[0]).toContain("grok-tui");
    }
  });
});

describe("Claude Code reads AGENTS.md on its own (memory docs, v2.1.277+)", () => {
  test("the root AGENTS.md label says when Claude Code reads it, not only through an import", () => {
    const root = classify("AGENTS.md").tools.find((t) => t.startsWith("claude-code"));
    expect(root).toBe("claude-code (when no CLAUDE.md or CLAUDE.local.md is in the start folder or above it; otherwise only through @AGENTS.md)");
  });
  test("a nested AGENTS.md lists Claude Code too, with its condition", () => {
    const nested = classify("packages/api/AGENTS.md");
    expect(nested.tools).toContain("claude-code (once Claude reads a file here, when no CLAUDE.md or CLAUDE.local.md shadows it)");
    expect(nested.tools).toEqual(expect.arrayContaining(["codex", "cursor", "grok-tui", "copilot"]));
  });
  test("CLAUDE.md lists the Grok Build surfaces; .claude/CLAUDE.md is not a Grok Build file", () => {
    expect(classify("CLAUDE.md").tools).toEqual(["claude-code", "cursor", "grok-tui", "windsurf"]);
    // Devin CLI v3000.18.2 (22 December 2026) also loads it; see review-md.test.ts.
    expect(classify(".claude/CLAUDE.md").tools.filter((t) => /cursor|grok/.test(t))).toEqual([]);
  });
});

describe("subagent fields (sub-agents docs, read 22 December 2026)", () => {
  const agent = (fm: string): string => `---\n${fm}\n---\n\nYou review code.\n`;
  test("autoCompactWindow, permissionMode: manual and model: fable are not reported", async () => {
    const root = project({ ".claude/agents/reviewer.md": agent("name: reviewer\ndescription: Reviews diffs. Use after edits.\nmodel: fable\npermissionMode: manual\nautoCompactWindow: 200000") });
    const f = (await lint(root)).filter((x) => x.severity !== "note");
    expect(f.map((x) => `${x.ruleId} ${x.message}`)).toEqual([]);
  });
  test("a misspelled autoCompactWindow is still an unknown key, and the message names the real one", async () => {
    const root = project({ ".claude/agents/reviewer.md": agent("name: reviewer\ndescription: Reviews diffs.\nautoCompactWindw: 200000") });
    const f = of(await lint(root), "unknown-key");
    expect(f.map((x) => x.line)).toEqual([4]);
    expect(f[0]!.message).toContain("autoCompactWindow");
  });
  test("a name with no description says Claude Code skips the file; no name says it is documentation", async () => {
    const root = project({
      ".claude/agents/a.md": agent("name: a"),
      ".claude/agents/b.md": agent("description: Reviews diffs."),
    });
    const f = await lint(root);
    expect(of(f, "missing-description").find((x) => x.path.endsWith("a.md"))?.message).toContain("Claude Code skips a subagent that has a name but no description");
    expect(of(f, "missing-name").find((x) => x.path.endsWith("b.md"))?.message).toContain("treats this file as documentation kept beside your agents");
  });
});

describe("Devin Desktop and CLI (formerly Windsurf)", () => {
  test(".devin/rules/*.md and .devin/global_rules.md are Devin rules; the legacy .windsurf files still are", () => {
    expect(classify(".devin/rules/tests.md")).toMatchObject({ kind: "windsurf-rule", tools: ["windsurf"], load: "every-session" });
    expect(classify(".devin/global_rules.md")).toMatchObject({ kind: "windsurf-rule", load: "every-session" });
    expect(classify(".windsurf/global_rules.md")).toMatchObject({ kind: "windsurf-rule", load: "every-session" });
    expect(classify("pkg/.devin/rules/x.md")).toMatchObject({ kind: "windsurf-rule", load: "on-demand" });
    expect(classify(".windsurf/rules/a.md").kind).toBe("windsurf-rule");
    expect(classify(".devin/notes.md").kind).toBe("markdown");
    expect(classify("AGENTS.md").tools).toContain("windsurf");
  });

  test("a trigger in .devin/rules sets when it loads, and only .devin/global_rules.md loads when both exist", async () => {
    const root = project({
      ".devin/rules/always.md": "---\ntrigger: always_on\n---\n- a\n",
      ".devin/rules/tests.md": "---\ntrigger: glob\nglobs: \"**/*.test.ts\"\n---\n- t\n",
      ".devin/global_rules.md": "- g\n",
      ".windsurf/global_rules.md": "- old\n",
    });
    expect(classify(".devin/rules/tests.md").load).toBe("every-session");
    const p = await planFor(root, "", "windsurf");
    expect(counted(p).sort()).toEqual([".devin/global_rules.md", ".devin/rules/always.md"]);
  });

  test("the 12,000-character limit, which the Devin pages no longer state, applies to legacy .windsurf files only", async () => {
    const big = `- ${"x".repeat(12_100)}\n`;
    const root = project({ ".devin/rules/big.md": big, ".windsurf/rules/big.md": big });
    const f = of(await lint(root), "length").filter((x) => x.message.includes("12,000"));
    expect(f.map((x) => x.path)).toEqual([".windsurf/rules/big.md"]);
  });

  test("agents-md-unread-variant says Devin reads AGENTS.local.md; AGENTS.override.md wording is unchanged", async () => {
    const root = project({ "AGENTS.md": "# A\n", "AGENTS.local.md": "# Mine\n", "AGENTS.override.md": "# O\n" });
    const f = of(await lint(root), "agents-md-unread-variant");
    const local = f.find((x) => x.path === "AGENTS.local.md")!;
    expect(local.message).toContain("only Devin (Desktop and CLI, formerly Windsurf) loads it");
    expect(local.message).not.toContain("reach no agent");
    expect(f.find((x) => x.path === "AGENTS.override.md")!.message).toContain("Codex reads this file instead of the AGENTS.md beside it");
  });
});

describe("VS Code: Copilot harness vs the deprecated Local harness (custom instructions reference)", () => {
  test("AGENTS.md from the root to the start folder is counted with no setting; nested ones load when the agent works there", async () => {
    const root = project({ "AGENTS.md": "# Root\n", "pkg/AGENTS.md": "# Pkg\n", "pkg/sub/AGENTS.md": "# Sub\n", ".github/copilot-instructions.md": "# Repo\n" }, [".git"]);
    const p = await planFor(root, "pkg", "copilot");
    expect(counted(p).sort()).toEqual([".github/copilot-instructions.md", "AGENTS.md", "pkg/AGENTS.md"]);
    expect(stepOf(p, "pkg/sub/AGENTS.md")).toMatchObject({ trigger: "on-read", counted: false });
    expect(stepOf(p, "pkg/sub/AGENTS.md")!.when).not.toContain("chat.useNestedAgentsMdFiles");
    expect(p.notes.join(" ")).toContain("The Local harness is deprecated");
  });
  test("CLAUDE.md is counted since the 28 December recheck; CLAUDE.local.md is still the Local harness only", async () => {
    const root = project({ "CLAUDE.md": "# C\n", "CLAUDE.local.md": "# L\n", ".github/copilot-instructions.md": "# Repo\n" }, [".git"]);
    const p = await planFor(root, "", "copilot");
    expect(counted(p)).toEqual([".github/copilot-instructions.md", "CLAUDE.md"]);
    expect(stepOf(p, "CLAUDE.local.md")).toMatchObject({ trigger: "setting", counted: false });
    expect(stepOf(p, "CLAUDE.local.md")!.when).toContain("the Copilot harness doesn't list it");
  });
});
