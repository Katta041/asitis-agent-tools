// MCP configs a tool ignores, skips or can't start. The checks and what was tested are in
// checks/mcp-config.ts. Docs read 23 December 2026. Opt-in with include: ["config"].

import { rule, type RuleMeta } from "./types.js";

const CLAUDE_MCP = "https://code.claude.com/docs/en/mcp";
const VSCODE_MCP = "https://code.visualstudio.com/docs/agents/reference/mcp-configuration";

export const MCP_CONFIG_RULES: RuleMeta[] = [
  rule({
    id: "mcp-root-key",
    category: "config",
    defaultSeverity: "warning",
    summary: "MCP servers are under a top-level key this tool does not read",
    why: "VS Code reads \"servers\" in .vscode/mcp.json; Claude Code, Cursor and Copilot CLI read \"mcpServers\". With the wrong key Claude Code 2.1.357 and Cursor's CLI loaded no server and gave no error.",
    source: VSCODE_MCP,
    severityVaries: "a note for a .mcp.json in the Visual Studio form (\"servers\" with \"inputs\", or next to a solution or project file)",
  }),
  rule({
    id: "mcp-server-invalid",
    category: "config",
    defaultSeverity: "warning",
    summary: "An MCP server entry the tool skips or can't start",
    why: "Claude Code skips an entry with a url and no type, an unknown type, or neither a command nor a url, and says so only in claude mcp list and /mcp. In Cursor's CLI one bad entry stops every server in the file from loading.",
    source: CLAUDE_MCP,
  }),
  rule({
    id: "mcp-variable-literal",
    category: "config",
    defaultSeverity: "warning",
    summary: "An MCP config uses a variable form this tool passes on as plain text",
    why: "Claude Code expands ${VAR}, VS Code ${env:VAR} and ${input:id}, Gemini CLI $VAR and ${VAR}. The wrong form isn't an error: the server gets the text \"${input:token}\" as its token and fails to sign in.",
    source: CLAUDE_MCP,
    severityVaries: "a note for ${input:id} in a .mcp.json that declares \"inputs\" or sits next to a Visual Studio solution or project file",
  }),
  rule({
    id: "mcp-config-unread",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "An MCP config in .claude/, where Claude Code does not look",
    why: "Project servers load from .mcp.json at the root. With the same file at .claude/mcp.json or .claude/.mcp.json, Claude Code 2.1.357 started no server and printed nothing.",
    source: CLAUDE_MCP,
    severityVaries: "a note when the root has a .mcp.json as well",
  }),
];
