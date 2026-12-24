// What each tool does with the fields in SKILL.md frontmatter, and which project folders it loads
// skills from. checks/skill-fields.ts reports from it, and the table in
// scripts/rule-docs/skill-field-ignored.md is checked against it by test/skill-fields.test.ts.
//
// Everything here was read or run on 23 December 2026:
// - Claude Code: the frontmatter reference in its skills docs. Run with 2.1.357: a skill with
//   disable-model-invocation: true isn't in the model's list and still runs from /name, and a skill in
//   .agents/skills isn't loaded at all.
// - Codex: SkillFrontmatter in codex-rs/skills/src/parser.rs (commit 11be221f5a) has name,
//   description and metadata.short-description and nothing else. Run with codex-cli 0.180.0:
//   "codex debug prompt-input" lists a skill with disable-model-invocation: true for the model, and
//   leaves it out once agents/openai.yaml says policy: allow_implicit_invocation: false. It lists
//   user-invocable: false skills the same as any other. A skill with no description isn't loaded.
//   Skills in .codex/skills load too, and so do folders and skills symlinked into .agents/skills.
// - Gemini CLI: parseFrontmatter in packages/core/src/skills/skillLoader.ts (commit 2c4e541ce7) keeps
//   name and description only. "gemini skills list" (0.74.1) shows a disable-model-invocation skill
//   as enabled. Its docs say the user is asked before a skill is activated.
// - Cline: loadSkillMetadata in apps/vscode and parseSkillConfigFromMarkdown in sdk/packages/core
//   (commit 9989d14323) act on name, description, disabled and enabled. The repo never mentions
//   disable-model-invocation, user-invocable or argument-hint. Run with @cline/core 0.2.3:
//   its skills tool offers a disable-model-invocation skill from .claude/skills as enabled, and one that
//   also has disabled: true as disabled.
// - Copilot CLI: "Skill frontmatter fields" in the CLI command reference. A field it doesn't know is a
//   warning, not a rejection (changelog). 1.0.128 rejected plugin skills with argument-hint or
//   user-invocable; 1.0.129 loads them again (github/copilot-cli issue 5774).
// - Grok Build (formerly Cursor): the Agents Window skills page, and for the Terminal UI the "Skills
//   and plugins" page: "Extra keys are ignored".
// - OpenCode: packages/core/src/config/plugin/skill-file.ts (commit 0ba8cb07ad) and its skills docs.
// - Devin CLI: "All Frontmatter Fields" on its Creating Skills page. It has triggers: [user] for
//   manual-only skills, and doesn't say what it does with disable-model-invocation.
// - claude.ai uploads, the Skills API and package_skill.py: "Using skill frontmatter outside Claude
//   Code" in the Claude Code skills docs. Any other field fails the upload.

export type FieldUse = "honoured" | "ignored" | "rejected" | "unknown";

export const SKILL_FIELDS = ["disable-model-invocation", "user-invocable", "argument-hint", "allowed-tools", "model", "context", "paths", "hooks"] as const;
export type SkillField = (typeof SKILL_FIELDS)[number];

export interface SkillTool {
  id: string;
  name: string;
  /** Project folders the tool loads skills from, per its docs or source. */
  folders: readonly string[];
  /** In SKILL_FIELDS order. */
  use: Readonly<Record<SkillField, FieldUse>>;
  source: string;
}

const row = (...u: [FieldUse, FieldUse, FieldUse, FieldUse, FieldUse, FieldUse, FieldUse, FieldUse]): Record<SkillField, FieldUse> =>
  Object.fromEntries(SKILL_FIELDS.map((f, i) => [f, u[i]!])) as Record<SkillField, FieldUse>;

const Y = "honoured";
const N = "ignored";
const X = "rejected";
const U = "unknown";

export const SKILL_TOOLS: readonly SkillTool[] = [
  { id: "claude-code", name: "Claude Code", folders: [".claude/skills"], use: row(Y, Y, Y, Y, Y, Y, Y, Y), source: "https://code.claude.com/docs/en/skills#frontmatter-reference" },
  { id: "codex", name: "Codex", folders: [".agents/skills", ".codex/skills"], use: row(N, N, N, N, N, N, N, N), source: "https://github.com/openai/codex/blob/11be221f5a8623e7a9e32b446a26106eec7ccca4/codex-rs/skills/src/parser.rs" },
  { id: "copilot-cli", name: "Copilot CLI", folders: [".github/skills", ".agents/skills", ".claude/skills", ".copilot/skills"], use: row(Y, Y, Y, Y, U, U, U, U), source: "https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference" },
  { id: "grok-agents-window", name: "Grok Build Agents Window (Cursor)", folders: [".agents/skills", ".cursor/skills", ".claude/skills", ".codex/skills"], use: row(Y, U, U, U, U, U, Y, U), source: "https://docs.grok.com/build/agents-window/skills" },
  { id: "grok-tui", name: "Grok Build Terminal UI", folders: [".grok/skills", ".claude/skills"], use: row(Y, Y, Y, N, N, N, Y, N), source: "https://docs.grok.com/build/features/skills-plugins-marketplaces" },
  { id: "gemini-cli", name: "Gemini CLI", folders: [".gemini/skills", ".agents/skills"], use: row(N, N, N, N, N, N, N, N), source: "https://github.com/google-gemini/gemini-cli/blob/2c4e541ce7e0b0b01800f46a6c64c35a4c316979/packages/core/src/skills/skillLoader.ts" },
  { id: "opencode", name: "OpenCode", folders: [".opencode/skills", ".claude/skills", ".agents/skills"], use: row(Y, N, N, N, N, N, N, N), source: "https://github.com/anomalyco/opencode/blob/0ba8cb07adf79ac1efe4325ba65aa33279d6b28e/packages/core/src/config/plugin/skill-file.ts" },
  { id: "cline", name: "Cline", folders: [".cline/skills", ".clinerules/skills", ".claude/skills", ".agents/skills"], use: row(N, N, N, U, U, U, U, U), source: "https://github.com/cline/cline/blob/9989d14323e87ca176c90916100e9437751b9129/sdk/packages/core/src/extensions/config/user-instruction-config-loader.ts" },
  { id: "devin-cli", name: "Devin CLI", folders: [".devin/skills", ".agents/skills", ".windsurf/skills", ".claude/skills", ".github/skills", ".codex/skills", ".kiro/skills"], use: row(U, U, Y, Y, Y, U, U, U), source: "https://docs.devin.ai/cli/extensibility/skills/creating-skills" },
  { id: "claude-ai", name: "claude.ai upload and Skills API", folders: [], use: row(X, X, X, Y, X, X, X, X), source: "https://code.claude.com/docs/en/skills#using-skill-frontmatter-outside-claude-code" },
];

/** The project folders skills are loaded from, by any tool above. */
export const SKILL_FOLDERS: readonly string[] = [...new Set(SKILL_TOOLS.flatMap((t) => t.folders))];

export const skillTool = (id: string): SkillTool => {
  const t = SKILL_TOOLS.find((x) => x.id === id);
  if (!t) throw new Error(`unknown skill tool ${id}`);
  return t;
};
