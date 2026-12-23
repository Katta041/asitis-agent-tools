// skill-field-ignored: disable-model-invocation on a skill that Codex, Cline or Gemini CLI also loads and
// ignores. Each reader has a case that fires and the cases that must stay quiet. Fixtures are synthetic.

import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { Deadline } from "../src/discover.js";
import type { Finding } from "../src/findings.js";
import { CAPS } from "../src/limits.js";
import { Sandbox } from "../src/paths.js";
import { setsImplicitInvocation } from "../src/policy/codex-skill.js";
import { lintProject } from "../src/project.js";
import { SKILL_FIELDS, SKILL_TOOLS } from "../src/skill-fields.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

function project(files: Record<string, string>, links: Record<string, string> = {}): string {
  const t = tempDir("asitis-skill-fields-");
  temps.push(t.cleanup);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(t.dir, rel)), { recursive: true });
    writeFileSync(path.join(t.dir, rel), body);
  }
  for (const [at, target] of Object.entries(links)) {
    const abs = path.join(t.dir, at);
    mkdirSync(path.dirname(abs), { recursive: true });
    // A junction needs an absolute target.
    if (process.platform === "win32") symlinkSync(path.resolve(path.dirname(abs), target), abs, "junction");
    else symlinkSync(target, abs, "dir");
  }
  return t.dir;
}

async function lintIn(root: string, targets?: string[]): Promise<Finding[]> {
  const sandbox = await Sandbox.create([root]);
  const p = await lintProject(sandbox, { include: [], deadline: new Deadline(CAPS.callBudgetMs), maxFiles: CAPS.walkMaxFiles, ...(targets ? { targets } : {}) });
  return p.findings().filter((f) => f.ruleId === "skill-field-ignored");
}
const lint = (files: Record<string, string>, links?: Record<string, string>): Promise<Finding[]> => lintIn(project(files, links));

const skill = (name: string, extra = "disable-model-invocation: true\n", body = "Tag it and push."): string =>
  `---\nname: ${name}\ndescription: Cuts the ${name} release.\n${extra}---\n\n${body}\n`;
const POLICY = "policy:\n  allow_implicit_invocation: false\n";

describe("Codex", () => {
  test("a manual-only skill in .agents/skills with no openai.yaml is a warning on the field's line", async () => {
    const fs = await lint({ ".agents/skills/ship/SKILL.md": skill("ship") });
    expect(fs).toHaveLength(1);
    expect(fs[0]).toMatchObject({ severity: "warning", path: ".agents/skills/ship/SKILL.md", line: 4 });
    expect(fs[0]!.message).toContain("Codex also loads skills from .agents/skills");
    expect(fs[0]!.message).toContain("create .agents/skills/ship/agents/openai.yaml with the line policy: {allow_implicit_invocation: false}");
    expect(fs[0]!.message).not.toMatch(/Gemini|Cline/);
  });

  test("an openai.yaml with the policy is the fix, in block or flow form", async () => {
    expect(await lint({ ".agents/skills/ship/SKILL.md": skill("ship"), ".agents/skills/ship/agents/openai.yaml": POLICY })).toEqual([]);
    expect(await lint({ ".agents/skills/ship/SKILL.md": skill("ship"), ".agents/skills/ship/agents/openai.yaml": "policy: {allow_implicit_invocation: false}\n" })).toEqual([]);
  });

  test("an openai.yaml that only has display fields is told what to add", async () => {
    const fs = await lint({ ".agents/skills/ship/SKILL.md": skill("ship"), ".agents/skills/ship/agents/openai.yaml": "interface:\n  display_name: Ship\n# allow_implicit_invocation: false\n" });
    expect(fs).toHaveLength(1);
    expect(fs[0]!.message).toContain("Codex takes this from .agents/skills/ship/agents/openai.yaml, which doesn't set it. Set policy.allow_implicit_invocation to false there");
  });

  test("an explicit true is the author's decision", async () => {
    expect(await lint({ ".agents/skills/ship/SKILL.md": skill("ship"), ".agents/skills/ship/agents/openai.yaml": "policy:\n  allow_implicit_invocation: true\n" })).toEqual([]);
  });

  test(".codex/skills, a package's own .agents/skills and a grouped skill count", async () => {
    const fs = await lint({
      ".codex/skills/a/SKILL.md": skill("a"),
      "packages/api/.agents/skills/b/SKILL.md": skill("b"),
      ".agents/skills/group/c/SKILL.md": skill("c"),
    });
    expect(fs.map((f) => f.path)).toEqual([".agents/skills/group/c/SKILL.md", ".codex/skills/a/SKILL.md", "packages/api/.agents/skills/b/SKILL.md"]);
  });

  test("a named file is checked the same way", async () => {
    const root = project({ ".agents/skills/ship/SKILL.md": skill("ship"), ".agents/skills/b/SKILL.md": skill("b") });
    expect((await lintIn(root, [path.join(root, ".agents/skills/ship/SKILL.md")])).map((f) => f.path)).toEqual([".agents/skills/ship/SKILL.md"]);
  });

  test("quiet: field off or absent, no description, a name Codex refuses, broken YAML", async () => {
    expect(await lint({
      ".agents/skills/a/SKILL.md": skill("a", "disable-model-invocation: false\n"),
      ".agents/skills/b/SKILL.md": skill("b", "user-invocable: false\nargument-hint: \"[x]\"\nmodel: opus\n"),
      ".agents/skills/c/SKILL.md": "---\nname: c\ndisable-model-invocation: true\n---\n\nGo.\n",
      ".agents/skills/d/SKILL.md": skill("d".repeat(65)),
      ".agents/skills/e/SKILL.md": "---\nname: [e\ndisable-model-invocation: true\n---\n\nGo.\n",
      ".agents/skills/f/SKILL.md": skill("f", "", "Set `disable-model-invocation: true` in it."),
    })).toEqual([]);
  });

  test("quiet: fixtures, examples, templates, another skill's own copy, a hidden folder", async () => {
    expect(await lint({
      "tests/fixtures/app/.agents/skills/a/SKILL.md": skill("a"),
      "examples/app/.agents/skills/b/SKILL.md": skill("b"),
      "templates/app/.agents/skills/c/SKILL.md": skill("c"),
      ".claude/skills/pack/.agents/skills/d/SKILL.md": skill("d"),
      ".agents/skills/.cache/e/SKILL.md": skill("e"),
    })).toEqual([]);
  });
});

describe("skills only Claude Code or a tool that honours the field loads", () => {
  test("quiet in .claude/skills, .github/skills, .cursor/skills, .opencode/skills and a plugin", async () => {
    expect(await lint({
      ".claude/skills/a/SKILL.md": skill("a"),
      ".github/skills/b/SKILL.md": skill("b"),
      ".cursor/skills/c/SKILL.md": skill("c"),
      ".opencode/skills/d/SKILL.md": skill("d"),
      "skills/e/SKILL.md": skill("e"),
      "AGENTS.md": "# Project\n\n- Use pnpm.\n",
      "GEMINI.md": "# Project\n\n- Use pnpm.\n",
      ".codex/config.toml": "model = \"x\"\n",
    })).toEqual([]);
  });

  test("quiet for a .claude/skills skill with an unrelated copy in .agents/skills that has the policy", async () => {
    expect(await lint({ ".claude/skills/a/SKILL.md": skill("a"), ".agents/skills/a/SKILL.md": skill("a"), ".agents/skills/a/agents/openai.yaml": POLICY })).toEqual([]);
  });
});

describe("symlinks", () => {
  test(".agents/skills linked to .claude/skills: the same file, so Codex loads it", async () => {
    const fs = await lint({ ".claude/skills/a/SKILL.md": skill("a") }, { ".agents/skills": "../.claude/skills" });
    expect(fs).toHaveLength(1);
    expect(fs[0]!.message).toContain("Codex also loads skills from .agents/skills");
    expect(fs[0]!.message).toContain("create .claude/skills/a/agents/openai.yaml");
  });

  test(".claude/skills linked to .agents/skills, and one skill linked on its own", async () => {
    expect(await lint({ ".agents/skills/a/SKILL.md": skill("a") }, { ".claude/skills": "../.agents/skills" })).toHaveLength(1);
    const one = await lint({ "skills/a/SKILL.md": skill("a"), "skills/b/SKILL.md": skill("b") }, { ".agents/skills/a": "../../skills/a" });
    expect(one).toHaveLength(1);
    expect(one[0]!.message).toContain("create skills/a/agents/openai.yaml");
  });

  test("the policy is found through the link", async () => {
    expect(await lint({ ".claude/skills/a/SKILL.md": skill("a"), ".claude/skills/a/agents/openai.yaml": POLICY }, { ".agents/skills": "../.claude/skills" })).toEqual([]);
  });
});

describe("Cline and Gemini CLI", () => {
  test("Cline: .claude/skills counts only when the project uses Cline", async () => {
    const files = { ".claude/skills/a/SKILL.md": skill("a") };
    expect(await lint(files)).toEqual([]);
    const fs = await lint({ ...files, ".clinerules/style.md": "Use tabs.\n" });
    expect(fs).toHaveLength(1);
    expect(fs[0]).toMatchObject({ severity: "warning", path: ".claude/skills/a/SKILL.md" });
    expect(fs[0]!.message).toContain("Cline also loads skills from .claude/skills");
  });

  test("Cline: its own folder counts, a skill turned off there doesn't, nor one nested too deep", async () => {
    expect((await lint({
      ".cline/skills/a/SKILL.md": skill("a"),
      ".clinerules/skills/b/SKILL.md": skill("b", "disable-model-invocation: true\ndisabled: true\n"),
      ".cline/skills/group/c/SKILL.md": skill("c"),
    })).map((f) => f.path)).toEqual([".cline/skills/a/SKILL.md"]);
  });

  test("Gemini CLI: a note in .gemini/skills, a mention next to a Codex finding, never alone in .agents/skills", async () => {
    const own = await lint({ ".gemini/skills/a/SKILL.md": skill("a") });
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ severity: "note" });
    expect(own[0]!.message).toContain("gemini skills disable a --scope workspace");
    const both = await lint({ ".agents/skills/a/SKILL.md": skill("a"), "GEMINI.md": "# Project\n\n- Use pnpm.\n" });
    expect(both).toHaveLength(1);
    expect(both[0]!.message).toContain("Gemini CLI (which asks you before it activates one) ignores it here too");
    expect(await lint({ ".agents/skills/a/SKILL.md": skill("a"), ".agents/skills/a/agents/openai.yaml": POLICY, "GEMINI.md": "# Project\n\n- Use pnpm.\n" })).toEqual([]);
  });
});

describe("grouping", () => {
  const many = (n: number, extra: Record<string, string> = {}): Record<string, string> => ({
    ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`.agents/skills/s${i}/SKILL.md`, skill(`s${i}`)])),
    ...extra,
  });

  test("three are listed one by one, four or more once with the names", async () => {
    expect(await lint(many(3))).toHaveLength(3);
    const fs = await lint(many(8));
    expect(fs).toHaveLength(1);
    expect(fs[0]!.path).toBe(".agents/skills/s0/SKILL.md");
    expect(fs[0]!.message).toContain("7 more skills in .agents/skills have the same problem, listed here once: s1, s2, s3, s4, s5 and 2 more");
  });

  test("a new skill in the group changes the fingerprint, so a baseline doesn't cover it", async () => {
    expect((await lint(many(5)))[0]!.fingerprint).not.toBe((await lint(many(6)))[0]!.fingerprint);
  });

  test("a suppressed or ignored first skill doesn't hide the rest", async () => {
    const sup = skill("s0", "disable-model-invocation: true\n", "<!-- asitis-disable-file skill-field-ignored -->\nGo.");
    const a = (await lint(many(6, { ".agents/skills/s0/SKILL.md": sup }))).filter((f) => !f.suppressed);
    expect(a.map((f) => f.path)).toEqual([".agents/skills/s1/SKILL.md"]);
    const b = await lint(many(6, { ".asitisrc.json": '{ "ignore": [".agents/skills/s0/**"] }' }));
    expect(b.map((f) => f.path)).toEqual([".agents/skills/s1/SKILL.md"]);
  });
});

describe("read policy and table", () => {
  test("only agents/openai.yaml opens in the codex-skill class", async () => {
    const root = project({ ".agents/skills/a/agents/openai.yaml": POLICY, ".agents/skills/a/agents/other.yaml": POLICY, "openai.yaml": POLICY, ".agents/skills/a/agents/big/agents/openai.yaml": "#".repeat(70_000) });
    const sb = await Sandbox.create([root]);
    expect((await sb.openAs("codex-skill", ".agents/skills/a/agents/openai.yaml")).buf.toString()).toBe(POLICY);
    await expect(sb.openAs("codex-skill", ".agents/skills/a/agents/other.yaml")).rejects.toThrow(/reads no other YAML/);
    await expect(sb.openAs("codex-skill", "openai.yaml")).rejects.toThrow(/reads no other YAML/);
    await expect(sb.openAs("codex-skill", ".agents/skills/a/agents/big/agents/openai.yaml")).rejects.toThrow(/too large/i);
  });

  test("setsImplicitInvocation reads quoted keys and stays linear on long lines", () => {
    expect(setsImplicitInvocation('"allow_implicit_invocation": false')).toBe(true);
    expect(setsImplicitInvocation("policy:\r\n  allow_implicit_invocation: false\r\n")).toBe(true);
    expect(setsImplicitInvocation("  # allow_implicit_invocation: false")).toBe(false);
    expect(setsImplicitInvocation("allow_implicit_invocation:")).toBe(false);
    const t0 = performance.now();
    setsImplicitInvocation(`allow_implicit_invocation${" ".repeat(64_000)}`);
    expect(performance.now() - t0).toBeLessThan(500);
  });

  test("the table on the rule page says what the code says", () => {
    const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../scripts/rule-docs/skill-field-ignored.md"), "utf8");
    expect(page).toContain(`| Tool | ${SKILL_FIELDS.map((f) => `\`${f}\``).join(" | ")} |`);
    for (const t of SKILL_TOOLS) expect(page).toContain(`| [${t.name}](${t.source}) | ${SKILL_FIELDS.map((f) => t.use[f]).join(" | ")} |`);
  });
});
