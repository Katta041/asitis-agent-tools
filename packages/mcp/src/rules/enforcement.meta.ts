// A prohibition in a file Claude Code loads that no permission rule or hook in the project backs.
// checks/enforcement.ts emits it; enforce.ts has the parsing and what each suggested rule was
// tested to block (Claude Code 2.1.357, 26 December 2026).

import { rule, SRC, type RuleMeta } from "./types.js";

export const ENFORCEMENT_RULES: RuleMeta[] = [
  rule({
    id: "rule-not-enforced",
    category: "config",
    defaultSeverity: "note",
    scope: "project",
    summary: "A file Claude Code loads forbids a command or a path, and no permission rule or hook backs it",
    why: "Claude Code's docs say CLAUDE.md shapes behavior but is not an enforcement layer; permission rules and PreToolUse hooks are what the client enforces. \"Never force push\" with nothing behind it holds only while the model follows it. Only the project's .claude/settings.json is read, so a rule in your personal, local or managed settings is not seen. Needs --include config.",
    source: SRC.memory,
    severityVaries: "a note; a warning when an allow rule or defaultMode acceptEdits in the same settings pre-approves what the line forbids",
  }),
];
