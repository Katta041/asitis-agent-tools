// Steering files no tool loads because of where they sit or how they're named. checks/unloaded.ts
// emits these. They come from the 23 Dec 2026 scan of the top 1,000 repos (52 repos had at least
// one). Sources, read 23 December 2026:
// - Claude Code skills docs: skills live in .claude/skills/<skill-name>/SKILL.md. Canary with Claude
//   Code 2.1.355: a loose .claude/skills/x.md never shows up as a skill; .claude/skills/x/skill.md and
//   a root claude.md load on a case-insensitive disk (macOS) and don't on a case-sensitive one.
// - Codex, codex-rs/core/src/agents_md.rs (commit ec29bc224d, 9 Dec 2026): looks up dir.join("AGENTS.md")
//   by exact name, so case only matches on a case-insensitive filesystem. Gemini CLI does the same
//   (packages/core/src/utils/memoryDiscovery.ts, path.join(currentDir, filename) then fs.access).
// - Grok Build rules docs: "Project rules live in .cursor/rules as .mdc files".
// - GitHub repository instructions: "The file name must end with .instructions.md". VS Code
//   (promptFileLocations.ts) types a file as instructions or a prompt by the .instructions.md and
//   .prompt.md suffix.

import { rule, SRC, type RuleMeta } from "./types.js";

export const UNLOADED_RULES: RuleMeta[] = [
  rule({
    id: "skill-not-in-folder",
    category: "format",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A loose .md file in a skills folder, which no tool loads as a skill",
    why: "Skills load from <skills folder>/<name>/SKILL.md only. A file like .claude/skills/review.md is never listed as a skill (tested with Claude Code 2.1.355), so its instructions never reach the agent.",
    source: SRC.skills,
  }),
  rule({
    id: "mdc-outside-rules",
    category: "format",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A .mdc rule file outside .cursor/rules, where Grok Build (formerly Cursor) doesn't read it",
    why: "Grok Build reads project rules from .cursor/rules/*.mdc. A .mdc file anywhere else, say .cursor/index.mdc, is never applied, whatever its alwaysApply or globs say.",
    source: SRC.cursorRules,
    severityVaries: "warning inside a .cursor folder; a note inside another agent folder (.agents, .claude, .github and so on), since a script may copy the file into .cursor/rules. Not reported anywhere else",
    severityBy: "location",
  }),
  rule({
    id: "instructions-suffix-missing",
    category: "format",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A file in .github/instructions without the .instructions.md suffix, which Copilot skips",
    why: "Copilot reads path-specific instructions from .github/instructions only when the file name ends with .instructions.md. GitHub's docs say the suffix is required, and VS Code picks the files by it. A page that a loaded file links to is read on demand, so it is not reported.",
    source: SRC.githubRepoInstructions,
  }),
  rule({
    id: "prompt-suffix-missing",
    category: "format",
    defaultSeverity: "note",
    scope: "project",
    summary: "A file in .github/prompts without the .prompt.md suffix, which VS Code doesn't list as a prompt",
    why: "VS Code reads prompt files from .github/prompts only when they end with .prompt.md. Reported only when the file has VS Code prompt frontmatter (agent, mode, tools or argument-hint): many repos keep prompts for GitHub Actions in that folder on purpose.",
    source: SRC.vscodePromptFiles,
  }),
  rule({
    id: "steering-file-case",
    category: "format",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A root instruction file with the wrong case (agents.md, claude.md), missed on Linux",
    why: "Claude Code, Codex and Gemini CLI look the file up by its exact name. On macOS and Windows file names ignore case, so agents.md still loads there; on Linux (CI, cloud agents, dev containers) it doesn't load at all. Tested with Claude Code 2.1.355 on a case-sensitive disk.",
    source: SRC.codexAgentsMd,
  }),
];
