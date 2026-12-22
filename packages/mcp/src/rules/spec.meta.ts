// Vendor-spec rules from the spec-gap research (sections 2 and 2b). No track owns these in 0.3.0;
// ids are reserved here so .asitisrc.json files and later work agree on them. agents-md-shadowed
// and codex-chain-over-budget are in drift.meta.ts (one id, one owner). Rules that need a new file kind use the kinds already
// added to kinds.ts; classify() itself changes only through the WP0 owner.

import { planned, rule, SRC, type RuleMeta } from "./types.js";

const f = (id: string, defaultSeverity: "error" | "warning" | "note", summary: string, why: string, source: string): RuleMeta =>
  planned({ id, category: "format", defaultSeverity, summary, why, source });

export const SPEC_RULES: RuleMeta[] = [
  // Claude Code and the Agent Skills spec
  f("portable-boolean", "note", "Skill boolean written as yes, no, on, off, 1 or 0", "Claude Code accepts these, but the spec validator and other clients read plain YAML booleans only.", SRC.skills),
  f("skill-nonstandard-key", "note", "SKILL.md key outside the Agent Skills spec", "Works in Claude Code; claude.ai, the Skills API and skills-ref reject the skill.", SRC.agentSkillsSpec),
  f("skill-metadata-type", "warning", "metadata is not a map of strings to strings", "The spec defines metadata as string keys to string values, and Claude Code drops a value that is not a map.", SRC.agentSkillsSpec),
  f("skill-enum", "error", "effort, context or shell has a value Claude Code does not accept", "An unknown value is rejected or ignored.", SRC.skills),
  f("skill-fork-only", "warning", "agent or background set without context: fork", "Those fields only apply with context: fork.", SRC.skills),
  f("skill-arguments-type", "error", "arguments is neither a string nor a list of strings", "Claude Code cannot read arguments of another type.", SRC.skills),
  f("skill-reserved-name", "error", "Skill uses a reserved name", "A skill called synced or anthropic-skills does not load.", SRC.skills),
  // Activated in 0.4.14 (checks/unloaded.ts). Canary 23 December 2026, Claude Code 2.1.355: skill.md loads on a
  // case-insensitive disk (macOS) and not on a case-sensitive one.
  rule({ id: "skill-filename-case", category: "format", defaultSeverity: "warning", scope: "project", summary: "SKILL.md is not spelled in upper case", why: "Tools look for SKILL.md by its exact name. skill.md loads on macOS and Windows, where file names ignore case, and is skipped on Linux, CI and cloud sandboxes (tested with Claude Code 2.1.355).", source: SRC.skills }),
  f("skill-compat-empty", "warning", "compatibility is present but empty", "The spec requires 1 to 500 characters when compatibility is given.", SRC.agentSkillsSpec),
  planned({ id: "skill-shell-injection", category: "security", defaultSeverity: "note", summary: "Skill runs a shell command before the prompt is sent", why: "A !`command` line or a ```! fence runs without a permission prompt when the skill is invoked.", source: SRC.skills }),
  f("skill-nested-reference", "note", "A file SKILL.md links to links to another local file", "The spec recommends keeping file references one level deep.", SRC.agentSkillsSpec),
  // Activated in 0.4.0 (checks/skill-triggers.ts). Skills docs and settings reference read 15 November 2026.
  rule({ id: "skill-listing-budget", category: "budget", defaultSeverity: "note", scope: "project", summary: "Skill descriptions that load together are longer than Claude Code's skill listing budget", why: "Claude Code fits skill names and descriptions into 1% of the context window (skillListingBudgetFraction 0.01; 8,000 characters is the documented fallback). Over the budget it keeps every name but drops the descriptions of the least-used skills, so Claude stops choosing them on its own.", source: SRC.skills }),
  rule({ id: "skill-shadowed-command", category: "format", defaultSeverity: "warning", scope: "project", summary: "A .claude/commands file has the same name as a skill, so the command never runs", why: "When a skill and a file in .claude/commands/ share a name, Claude Code runs the skill. Names are compared ignoring case.", source: SRC.skills }),
  f("agent-name-format", "error", "Subagent name contains a colon, starts with a hyphen or is too long", "Claude Code skips such a subagent file (names are at most 256 characters).", SRC.subagents),
  // Sub-agents docs, rechecked 22 December 2026: permissionMode takes default, acceptEdits, auto, dontAsk,
  // bypassPermissions, plan, "or manual as an alias for default"; model aliases are sonnet, opus, haiku
  // and fable. Use these lists if agent-enum or agent-model is built.
  f("agent-enum", "error", "Subagent permissionMode, memory, isolation, color or effort has an unknown value", "Unknown values are rejected or ignored. permissionMode also accepts manual, an alias for default.", SRC.subagents),
  f("agent-model", "warning", "model is not inherit, a Claude alias or a Claude model id", "An unknown model makes the subagent fail to start. The aliases are sonnet, opus, haiku and fable.", SRC.subagents),
  f("agent-skills-limit", "warning", "Subagent lists more than 32 skills", "Claude Code loads at most 32.", SRC.subagents),
  f("agent-plugin-ignored-key", "warning", "Plugin subagent uses a field plugins ignore", "permissionMode, hooks, mcpServers and initialPrompt are ignored for plugin agents.", SRC.plugins),
  planned({ id: "bypass-permissions", category: "security", defaultSeverity: "warning", summary: "Subagent sets permissionMode: bypassPermissions", why: "The subagent runs tools without asking. Worth a reviewer's look even where the parent mode makes it a no-op.", source: SRC.subagents }),
  // Activated in 0.4.14 (checks/claude-config.ts). Claude Code 2.1.355 skips the event with a warning only claude -p shows.
  rule({ id: "hook-event-unknown", category: "config", defaultSeverity: "warning", scope: "project", summary: "Hook event name is not a documented event", why: "Claude Code skips hooks under an unknown event name (tested on 2.1.355), so they never run. Event names are case-sensitive.", source: SRC.hooks }),
  f("hook-type-unknown", "error", "Hook handler type is not command, http, mcp_tool, prompt or agent", "An unknown handler type is rejected.", SRC.hooks),
  f("hook-once-ignored", "note", "once on a subagent hook", "once is honoured only in skill frontmatter.", SRC.hooks),
  f("claude-md-too-large", "error", "CLAUDE.md is larger than 4 MiB", "Claude Code skips a larger file entirely.", SRC.memory),
  f("claude-local-misplaced", "warning", "CLAUDE.local.md inside .claude/", "Only ./CLAUDE.local.md is a documented location; this file is not loaded.", SRC.memory),
  f("rule-paths-budget", "warning", "Rule paths expand to more than 1,000 patterns", "Claude Code caps brace expansion of paths.", SRC.memory),
  // Memory docs, path-specific rules (rechecked 22 December 2026): a [ that can't start a bracket
  // expression makes that one pattern invalid ("the rule's other patterns keep working"); to match a
  // literal [ "escape it inside single quotes, as in 'photos \[2024/**'".
  f("rule-paths-bracket", "note", "Rule paths glob has an unescaped [", "A [ starts a bracket expression such as [abc]; one that can't be read as one makes that pattern match nothing, while the rule's other patterns keep working. To match a literal [, escape it inside single quotes, as in 'photos \\[2024/**'.", SRC.memory),
  // codex-override-shadow was reserved here and retired in 0.3.0: agents-md-unread-variant (drift)
  // already reports an AGENTS.override.md that hides its AGENTS.md from Codex.
  // Activated in 0.4.14 (checks/unloaded.ts). codex-rs/core/src/agents_md.rs keeps a file only when its trimmed text is not empty.
  rule({ id: "empty-instructions", category: "format", defaultSeverity: "note", summary: "Instruction file is empty or whitespace", why: "Codex skips empty files and Claude Code adds nothing.", source: SRC.codexAgentsMd }),
  f("gemini-import-depth", "warning", "GEMINI.md import chain deeper than 5", "Gemini CLI stops importing at depth 5.", SRC.geminiMemport),
  f("gemini-import-outside", "warning", "GEMINI.md import resolves outside the project", "Gemini CLI rejects it without asking.", SRC.geminiMemport),
  f("output-style-field", "error", "Output style keep-coding-instructions or force-for-plugin is not a boolean", "Non-boolean values are not read.", SRC.outputStyles),
  // Activated in 0.4.14 (checks/unloaded.ts). Manifest reference, read 23 December 2026: "A CLAUDE.md at the plugin
  // root isn't loaded as context, and claude plugin validate warns when it finds one." A plugin at the repo root is
  // skipped: that CLAUDE.md is the repo's own too.
  rule({ id: "plugin-claude-md-ignored", category: "format", defaultSeverity: "warning", scope: "project", summary: "CLAUDE.md at a plugin root", why: "Claude Code never loads a plugin's own CLAUDE.md for people who install the plugin. It loads only for someone working in that folder of the repo.", source: SRC.pluginManifest }),
  f("memory-modified-format", "note", "Memory file modified is not an ISO 8601 timestamp", "The memory docs define modified as ISO 8601.", SRC.memory),

  // Cursor, Copilot, Windsurf and Cline
  // Grok Build rules docs (Agents Window rules page and Terminal UI project-rules page, read 22 December 2026):
  // "a .md file you put in .cursor/rules is ignored in the Agents Window and loaded in the Terminal UI",
  // in full every session with globs or alwaysApply "stripped rather than applied". Not an error on
  // either surface, so a warning. Activated in this release (lint.ts, kind grok-rule).
  rule({ id: "cursor-rule-md-ignored", category: "format", defaultSeverity: "warning", summary: "Plain .md file in .cursor/rules: Agents Window ignores it, Terminal UI always loads it", why: "Grok Build (formerly Cursor) reads two ways. The Agents Window reads only .mdc files in .cursor/rules and ignores a .md file there. The Terminal UI loads that .md file in full every session with its frontmatter stripped, so globs, description and alwaysApply do nothing.", source: SRC.cursorRules }),
  f("cursor-ignored-fields", "note", "alwaysApply: true together with globs or description", "With alwaysApply, Grok Build (formerly Cursor) ignores globs and description.", SRC.cursorRules),
  // Activated in 0.4.14 (checks/unloaded.ts). Help page, read 23 December 2026: "The .cursorrules file in your project
  // root is legacy and will be deprecated."
  rule({ id: "cursor-legacy-deprecated", category: "format", defaultSeverity: "note", summary: ".cursorrules is the legacy format", why: "Grok Build (formerly Cursor) says .cursorrules is legacy and will be deprecated; move to .cursor/rules/*.mdc.", source: SRC.cursorRulesHelp }),
  f("copilot-exclude-agent", "error", "excludeAgent is not code-review or cloud-agent", "Other values are not recognised; coding-agent was renamed to cloud-agent.", SRC.githubRepoInstructions),
  f("copilot-instructions-location", "warning", "*.instructions.md outside .github/instructions/", "VS Code looks for scoped instructions in .github/instructions/.", SRC.vscodeInstructions),
  // GitHub "Customize code review" tutorial (rechecked 22 December 2026): "Limit any single instruction
  // file to a maximum of about 1,000 lines. Beyond this, the quality of responses may deteriorate", and
  // "too long (over 1,000 lines)" is listed under "Instructions are ignored". It does not say only part is read.
  planned({ id: "copilot-review-length", category: "budget", defaultSeverity: "note", summary: "Copilot instructions longer than 1,000 lines", why: "GitHub advises keeping each instruction file to about 1,000 lines: beyond that the quality of Copilot code review's responses may deteriorate, and a file over 1,000 lines is a listed cause of ignored instructions.", source: "https://docs.github.com/en/copilot/tutorials/customize-code-review" }),
  f("prompt-agent-value", "warning", "Prompt file agent is not ask, agent, plan or a custom agent in the repo", "VS Code cannot route the prompt to an unknown agent.", SRC.vscodePromptFiles),
  // Activated in 0.4.14 as a note (checks/unloaded.ts). VS Code's promptValidator.ts (microsoft/vscode, 3 December 2026)
  // still reads mode when agent is missing and marks it "The 'mode' attribute has been deprecated. Please rename it to 'agent'."
  rule({ id: "prompt-mode-deprecated", category: "format", defaultSeverity: "note", summary: "Prompt file uses mode", why: "mode is no longer documented; use agent. VS Code still reads mode when agent is missing, and marks it deprecated.", source: SRC.vscodePromptFiles }),
  // Activated in 0.4.14 as a note (checks/unloaded.ts). Custom agent file reference, read 23 December 2026: "If you
  // have .chatmode.md files, rename them to .agent.md". .github/chatmodes is read only through the deprecated
  // chat.modeFilesLocations setting (Local harness, removed February 2027), so whether a default setup loads it is unverified.
  rule({ id: "chatmode-renamed", category: "format", defaultSeverity: "note", summary: "*.chatmode.md file", why: "Chat modes are now custom agents; rename to .agent.md. VS Code reads .github/chatmodes only through a deprecated setting of its Local harness.", source: "https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference" }),
  f("custom-agent-description", "error", "Custom agent has no description", "GitHub.com requires a description.", SRC.githubCustomAgents),
  f("custom-agent-target", "error", "Custom agent target is not vscode or github-copilot", "Other targets are not recognised.", SRC.githubCustomAgents),
  f("custom-agent-infer", "warning", "Custom agent uses infer", "infer is retired; use disable-model-invocation or user-invocable.", SRC.githubCustomAgents),
  planned({ id: "custom-agent-prompt-size", category: "budget", defaultSeverity: "error", summary: "Custom agent body longer than 30,000 characters", why: "GitHub.com rejects a longer prompt.", source: SRC.githubCustomAgents }),
  // VS Code custom agent file reference (page dated 15 December 2026): "Copilot doesn't accept handoffs,
  // agents, argument-hint, or advancedOptions", and "The Local harness is deprecated and will be removed
  // in February 2027". GitHub's custom agents reference: argument-hint and handoffs "are ignored".
  rule({ id: "custom-agent-github-ignored", category: "format", defaultSeverity: "note", summary: "handoffs, agents, argument-hint or advancedOptions in a custom agent", why: "VS Code's Copilot harness, its default, doesn't accept these fields, and Copilot on GitHub.com ignores argument-hint and handoffs. Only VS Code's Local harness reads them, and it is deprecated and goes away in February 2027.", source: SRC.vscodeAgentFileRef }),
  // Devin CLI rules page (read 22 December 2026) also accepts trigger: agent; include it if this is built.
  f("windsurf-trigger", "error", "Windsurf trigger is not always_on, model_decision, glob, manual or agent", "An unknown trigger means the rule never applies as intended.", SRC.windsurf),
  f("windsurf-trigger-incomplete", "warning", "glob trigger without globs, or model_decision without description", "The rule has nothing to match on.", SRC.windsurf),
  f("windsurf-legacy-file", "note", ".windsurfrules is the legacy single file", "Still read, but .devin/rules/*.md is the documented place.", SRC.windsurf),
  f("cline-paths-type", "error", "Cline rule paths is not a list of strings", "Cline expects an array of glob patterns.", SRC.cline),
  f("cline-paths-empty", "warning", "Cline rule has paths: []", "An empty list never activates the rule.", SRC.cline),
];
