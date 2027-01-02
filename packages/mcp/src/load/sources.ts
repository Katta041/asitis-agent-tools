// Where each piece of loading behaviour comes from. Every behaviour a model encodes has an id here
// with the URL of its doc, read 15 November 2026, and, when a canary run confirmed it, the tool version
// and date. Recheck these when a vendor changes its docs; scripts/canary/ has the canary recipe.
//
// Rechecked 22 December 2026. The URLs below are the final ones; the old cursor.com, docs.github.com,
// VS Code, Antigravity and Devin URLs they replace now redirect here. Cursor is now Grok Build: its
// desktop app is the Agents Window (cursor.ts) and its terminal product is the Terminal UI (grok.ts).
// cursorCliChangelog is the Grok Build changelog, which no longer has the Cursor CLI entry about
// nested AGENTS.md and nested always-apply rules, so that behaviour is marked assumed in cursor.ts.
//
// Copilot, Gemini CLI, Cursor and Codex read again 28 December 2026 (Gemini CLI at v0.74.1, Codex at
// 0.180.0 and main, Copilot CLI at 1.0.129). copilot.ts, gemini.ts, cursor.ts and why-items.ts say what changed.

import type { Basis } from "./types.js";

export const DOC = {
  claudeMemory: "https://code.claude.com/docs/en/memory",
  claudeMemoryLoad: "https://code.claude.com/docs/en/memory#how-claude-md-files-load",
  claudeImports: "https://code.claude.com/docs/en/memory#import-additional-files",
  claudeRules: "https://code.claude.com/docs/en/memory#organize-rules-with-claude/rules/",
  claudePathRules: "https://code.claude.com/docs/en/memory#path-specific-rules",
  claudeAgentsMd: "https://code.claude.com/docs/en/memory#when-claude-code-reads-agents-md",
  claudeOnDemandCut: "https://code.claude.com/docs/en/memory#claude-ignores-the-end-of-my-subdirectory-claude-md",
  claudeTooLarge: "https://code.claude.com/docs/en/memory#my-claude-md-is-too-large",
  claudeSkills: "https://code.claude.com/docs/en/skills",
  claudeLargeCodebases: "https://code.claude.com/docs/en/large-codebases",
  claudeSubagents: "https://code.claude.com/docs/en/sub-agents",
  claudeReviewMd: "https://code.claude.com/docs/en/code-review-customize",
  codexAgentsMd: "https://learn.chatgpt.com/docs/agent-configuration/agents-md",
  codexSource: "https://github.com/openai/codex/blob/main/codex-rs/core/src/agents_md.rs",
  codexReleases: "https://github.com/openai/codex/releases",
  geminiMd: "https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/gemini-md.md",
  geminiDiscovery: "https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/memoryDiscovery.ts",
  geminiTrust: "https://github.com/google-gemini/gemini-cli/blob/v0.74.1/packages/cli/src/config/settingsSchema.ts",
  geminiConfig: "https://github.com/google-gemini/gemini-cli/blob/v0.74.1/docs/reference/configuration.md",
  geminiContext: "https://github.com/google-gemini/gemini-cli/blob/v0.74.1/packages/core/src/context/memoryContextManager.ts",
  geminiSkills: "https://github.com/google-gemini/gemini-cli/blob/v0.74.1/packages/core/src/skills/skillManager.ts",
  geminiCommands: "https://github.com/google-gemini/gemini-cli/blob/v0.74.1/packages/cli/src/services/FileCommandLoader.ts",
  geminiMemport: "https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/memport.md",
  cursorRules: "https://docs.grok.com/build/agents-window/rules",
  cursorRulesHelp: "https://docs.grok.com/build/agents-window/help/customization/rules",
  cursorCliChangelog: "https://grok.com/product/build/changelog#terminal-ui",
  grokProjectRules: "https://docs.grok.com/build/features/project-rules",
  vscodeInstructions: "https://code.visualstudio.com/docs/agent-customization/custom-instructions",
  vscodeInstructionsRef: "https://code.visualstudio.com/docs/agents/reference/custom-instructions-reference",
  vscodeHarness: "https://code.visualstudio.com/docs/agents/run/agent-harnesses",
  vscodePromptFiles: "https://code.visualstudio.com/docs/agent-customization/prompt-files",
  copilotCliRef: "https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference",
  copilotCliChangelog: "https://github.com/github/copilot-cli/blob/main/changelog.md",
  vscodeAgentsRef: "https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference",
  vscodeSkillsRef: "https://code.visualstudio.com/docs/agents/reference/agent-skills-reference",
  copilotCliInstructions: "https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-custom-instructions",
  githubRepoInstructions: "https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/add-custom-instructions/add-repository-instructions",
  vscodeSkills: "https://code.visualstudio.com/docs/agent-customization/agent-skills",
  antigravityRules: "https://antigravity.google/docs/rules/",
  windsurf: "https://docs.devin.ai/desktop/devin-local/customizations",
  cline: "https://docs.cline.bot/customization/cline-rules",
  kiroSteering: "https://kiro.dev/docs/steering/",
} as const;

/** A canary run against a real tool: which behaviours it confirmed or contradicted. */
export interface CanaryRun {
  tool: string;
  version: string;
  date: string;
  confirmed: readonly string[];
}

/**
 * Canary runs recorded so far. Filled from runs of scripts/canary/run.sh. A behaviour
 * listed here gets basis "canary"; everything else keeps its documented or assumed basis.
 */
export const CANARY_RUNS: readonly CanaryRun[] = [
  {
    // The real CLI against a scripted model on localhost, folder trust off, planted projects. What each one covers
    // is at the top of gemini.ts and gemini-imports.ts. Not tried: interactive mode, Linux, Windows.
    tool: "gemini-cli",
    version: "0.74.1 (gemini -p, macOS)",
    date: "2026-12-31",
    confirmed: ["launch-chain", "jit", "imports", "settings", "system-md"],
  },
  {
    // 15 claude -p runs from five folders of two planted trees (scripts/canary).
    tool: "claude-code",
    version: "2.1.312",
    date: "2026-11-14",
    confirmed: [
      "root-claude-md", // CLAUDE.md and CLAUDE.local.md at the start folder
      "ancestor-claude-md", // CLAUDE.md files above the start folder
      "imports", // @imports at the start folder, four hops and not five
      "rules-no-paths-launch",
      "ancestor-rules-launch", // .claude/rules of folders above the start folder
      "path-rules-on-match", // including a no-slash pattern matching at any depth
      "nested-rules-on-read",
      "nested-claude-md-on-read", // and the folders between, and their imports
      "nested-agents-md-on-read",
      "agents-md-fallback", // AGENTS.md and .claude/AGENTS.md with no CLAUDE.md, with imports
      "ancestor-agents-md",
      "agents-md-shadowed",
      "skills-launch",
      "ancestor-skills",
      "nested-skills-on-read",
      "sibling-claude-md",
      "variants-never-read", // AGENTS.override.md, AGENTS.local.md, .agents/rules
      "agents-skills-not-read",
    ],
  },
  {
    // An ancestor CLAUDE.md with @AGENTS.md, started in a subfolder: an interactive session (driven in a
    // pseudo-terminal) asks to allow external imports; yes loads AGENTS.md in that and later sessions,
    // -p included; no keeps it off and the question does not come back; -p alone never loads it. An
    // ancestor import of a file inside the start folder loads without asking; a start-folder import of
    // ../x.md waits like an ancestor's. The 2026-11-14 run used -p only, which read as "not expanded".
    tool: "claude-code",
    version: "2.1.312 and 2.1.325",
    date: "2026-11-15",
    confirmed: ["external-imports-approval"],
  },
  {
    // claude -p, Haiku, project settings only, the InstructionsLoaded hook plus canary words. What each one
    // covers is in the list at the top of claude.ts.
    tool: "claude-code",
    version: "2.1.357",
    date: "2026-12-28",
    confirmed: ["nothing-to-load", "rule-ending", "items-above-git-root", "path-rules-dead", "linked-rule-outside"],
  },
  {
    // claude -p against a stand-in model that keeps what each request held. Also at the top of claude.ts.
    tool: "claude-code",
    version: "2.1.357",
    date: "2026-12-31",
    confirmed: ["imports-with-paths", "linked-rule-ending"],
  },
  {
    // codex exec against a scripted fake model on localhost, reading the request it sends: 55 hand-written
    // cases, 2,000 random repos and 174 start folders of 59 public ones. What each covers is at the top of codex.ts.
    tool: "codex",
    version: "CLI 0.179.0 (codex exec, macOS)",
    date: "2026-12-31",
    confirmed: ["git-root", "no-git", "chain", "override", "empty", "chain-budget", "below-cwd", "name-case", "link-unopened", "project-config"],
  },
  {
    // The real copilot binary against a scripted model on localhost, reading the requests it sends: 134
    // hand-written cases run three times each and 1,000 random repos. What each id covers is at the top of
    // copilot.ts. VS Code and the cloud agent were not run.
    tool: "copilot",
    version: "CLI 1.0.129 (headless, macOS)",
    date: "2026-12-31",
    confirmed: ["launch-chain", "nested", "imports", "rule", "rule-nested", "no-applyTo", "applyTo", "exclude-agent", "between", "table", "no-git", "above-root", "linked-outside"],
  },
];

export interface Behaviour {
  basis: Basis;
  source: string;
}

/** The basis and source for a behaviour id: canary when a run confirmed it, else the given default. */
export function behaviour(tool: string, id: string, fallback: Basis, source: string): Behaviour {
  for (const run of CANARY_RUNS) {
    if (run.tool === tool && run.confirmed.includes(id)) return { basis: "canary", source: `${source} (confirmed with a canary on ${run.tool} ${run.version}, ${run.date})` };
  }
  return { basis: fallback, source };
}
