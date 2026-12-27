// Claude Code configuration that loads and then does nothing (0.4.14). Checks in
// checks/claude-config.ts; names and keys in claude/names.ts. Docs read and behaviour tested with
// claude -p on Claude Code 2.1.355, 23 December 2026. hook-event-unknown is registered in spec.meta.ts,
// where its id was reserved.

import { rule, SRC, type RuleMeta } from "./types.js";

const TOOLS_DOC = "https://code.claude.com/docs/en/tools-reference";
const PERMISSIONS_DOC = "https://code.claude.com/docs/en/permissions";

export const CLAUDE_CONFIG_RULES: RuleMeta[] = [
  rule({
    id: "claude-tool-name-unknown",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A name in a hook matcher, tools list, allowed-tools or permission rule is not a Claude Code tool",
    why: "Tool names are case-sensitive and Claude Code drops names it does not know. Tested on 2.1.355: a subagent with tools \"read, bash\" started with no tools, skill allowed-tools: bash pre-approved nothing, and hook matchers MultiEdit, LS and edit never fired. Only files Claude Code reads are checked (.claude/ and Claude plugins).",
    source: TOOLS_DOC,
    severityVaries: "a warning for a wrong-case name, a subagent left with no tools, a hook matcher that never matches and a deny entry that blocks nothing; a note for a removed tool (MultiEdit, LS, TodoRead) next to working ones and an unknown name in allowed-tools",
  }),
  rule({
    id: "claude-hook-shape",
    category: "config",
    defaultSeverity: "error",
    scope: "project",
    summary: "A hooks block Claude Code skips, or that stops the settings file or subagent loading",
    why: "A subagent in .claude/agents with hooks it cannot read (hooks: [], or an event with no list of groups) is not loaded at all (tested on 2.1.357). In settings, tested on 2.1.355: a matcher group with no \"hooks\" list (the old flat {command, toolFilter} shape) makes Claude Code drop the whole settings file, permission rules included. An event that is not a list, a matcher that is not a string and a handler with no type are each skipped with a warning only claude -p shows.",
    source: SRC.hooks,
    severityVaries: "an error when the whole settings file or the subagent stops loading; a warning when one event, group or handler is skipped",
  }),
  rule({
    id: "hook-script-missing",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A hook command runs a script that is not in the repo or plugin",
    why: "A missing script is a non-blocking error, so the hook does nothing and nothing says so (tested on 2.1.355). With onFailure: \"block\" it blocks every matching action instead. Needs --include config.",
    source: SRC.hooks,
    severityVaries: "an error with onFailure \"block\"",
  }),
  rule({
    id: "hook-script-not-executable",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A hook command runs a script directly that does not have the execute bit",
    why: "The shell refuses to run it, the hook fails open and Claude Code says nothing (tested on 2.1.355; claude-code#94362 lost its deny guards this way). Calling it through bash or python works. Not checked on Windows. Needs --include config.",
    source: SRC.hooks,
    severityVaries: "an error with onFailure \"block\"",
  }),
  rule({
    id: "claude-settings-key-ignored",
    category: "config",
    defaultSeverity: "note",
    scope: "project",
    summary: "A settings.json key Claude Code does not read here: unknown, misplaced, deprecated or wrong scope",
    why: "Claude Code skips unknown keys without any warning (tested on 2.1.355 with buildCommand and customInstructions). mcpServers in settings.json starts no server; MCP servers belong in .mcp.json. includeCoAuthoredBy is deprecated in favour of attribution. Keys the settings reference scopes to user or managed settings do nothing in a project file.",
    source: SRC.settingsRef,
    severityVaries: "a warning for mcpServers, a key in the wrong case and includeCoAuthoredBy next to attribution; a note otherwise",
  }),
  rule({
    id: "claude-permission-rule-dead",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A permission rule that is skipped or can never match",
    why: "Tested on 2.1.355: mcp__server__:* in allow matched nothing (\":*\" is a Bash suffix), an allow rule with a glob in the MCP server part and a rule with text after the closing parenthesis were skipped, and Write(path) did not allow a write (only Edit and Read rules are checked against paths). On 2.1.357, deny rules Bash(git push * main:*), Read(/etc/hosts) and Read($HOME/file) each let the call through. A dead deny rule blocks nothing.",
    source: PERMISSIONS_DOC,
  }),
  rule({
    id: "agent-name-duplicate",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "Two different subagents in one .claude/agents folder share a name, so one is never loaded",
    why: "A subagent is known only by its name field, and subfolders don't count. With two files of the same name Claude Code loads one and drops the other, and only its debug log says so (tested on 2.1.357). Exact copies and nested .claude/agents folders are not flagged.",
    source: SRC.subagents,
  }),
  rule({
    id: "agent-skill-missing",
    category: "config",
    defaultSeverity: "note",
    scope: "project",
    summary: "A subagent's skills list names a skill this repo does not have",
    why: "skills preloads each named skill's content when the subagent starts. A name with no skill behind it preloads nothing, unless every user has that skill installed themselves. Plugin skills (with a colon) and Claude Code's bundled skills are not flagged.",
    source: SRC.subagents,
  }),
];
