// Read policy for agent config files (F9). Owner: WP6.
//
// The server's promise is that it never reads settings unless the caller opts in. So this policy
// refuses everything unless the call passed include "config", and even then it allows only these
// files at the top of the root folder:
//   .claude/settings.json, .mcp.json, .cursor/mcp.json, .grok/config.toml, .vscode/mcp.json,
//   .gemini/settings.json, .copilot/mcp-config.json (Copilot CLI 1.0.129, 18 December 2026: "Load ...
//   MCP servers from .copilot/mcp-config.json"), .github/mcp.json (Copilot CLI's other project file)
// (.cursor/cli.json was on this list until 22 December 2026, when no Grok Build page documented it any
// more; the Terminal UI keeps allow and deny rules in .grok/config.toml.)
// and, for the project's own name and URLs only, the root package.json and pyproject.toml.
// checks/claude-config.ts (0.4.14) also reads .claude/settings.json in subfolders and files named
// hooks/hooks.json (only a Claude plugin's are used), for hooks and settings that do nothing.
// The leak audit (checks/agent-leaks.ts) also reads, with the same opt-in:
//   - files named exactly .gitignore, at any depth, to tell whether local agent files are ignored;
//   - the first 4 KB of files named <uuid>.jsonl, to tell a Claude Code session transcript from
//     other data. It looks for key names only and never quotes the content.
// .claude/settings.local.json is personal and often holds tokens, so it needs "config-local" too.
// ~/.claude.json (Claude Code's own state, with OAuth data and per-project history) is never read,
// whatever the grants and whatever the root. Paths outside the root never reach a policy: the
// sandbox refuses them first.

import type { ReadPolicy } from "../paths.js";

/** Files the audit reads with include "config", root-relative, lower case. */
export const AGENT_CONFIG_FILES: readonly string[] = [".claude/settings.json", ".mcp.json", ".cursor/mcp.json", ".grok/config.toml", ".vscode/mcp.json", ".gemini/settings.json", ".copilot/mcp-config.json", ".github/mcp.json"];
/** MCP files in a place Claude Code never looks (checks/mcp-config.ts opens them only to see whether they hold a server). */
export const UNREAD_MCP_FILES: readonly string[] = [".claude/mcp.json", ".claude/.mcp.json"];
/** Root manifests read with include "config" for the project's own name and URLs only. */
export const AGENT_CONFIG_MANIFESTS: readonly string[] = ["package.json", "pyproject.toml"];
/** Read only with include "config-local". */
export const AGENT_CONFIG_LOCAL_FILE = ".claude/settings.local.json";
/** A Claude Code session transcript name (~/.claude/projects/<project>/<session>.jsonl). */
export const TRANSCRIPT_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/;
/** How much of a transcript-named file the leak audit reads. */
export const TRANSCRIPT_HEAD_BYTES = 4096;

const baseOf = (relPosix: string): string => relPosix.split("/").pop() ?? "";

export const AGENT_CONFIG_POLICY: ReadPolicy = {
  readClass: "agent-config",
  label: "agent config files",
  maxBytes: 256 * 1024,
  maxBytesFor: (relPosix) => (TRANSCRIPT_NAME.test(baseOf(relPosix)) ? TRANSCRIPT_HEAD_BYTES : 256 * 1024),
  refusal: (relPosix, ctx) => {
    const lower = relPosix.toLowerCase();
    const base = lower.split("/").pop() ?? "";
    if (base === ".claude.json" || base.startsWith(".claude.json.")) {
      return `${relPosix} is Claude Code's own state file (sign-in and per-project history); this server never reads it`;
    }
    if (!ctx.grants.has("config") && !ctx.grants.has("config-local")) {
      return `${relPosix} is an agent config file; reading agent config is not enabled without include "config"`;
    }
    if (lower === AGENT_CONFIG_LOCAL_FILE) {
      return ctx.grants.has("config-local") ? null : `${relPosix} holds personal settings and often tokens; it is read only with include "config-local"`;
    }
    if (AGENT_CONFIG_FILES.includes(lower) || UNREAD_MCP_FILES.includes(lower)) return null;
    // Claude Code settings in a subfolder (a project inside the repo) and a plugin's hooks/hooks.json,
    // read by checks/claude-config.ts for hooks that never run. Same opt-in as the files above.
    if (/(?:^|\/)\.claude\/settings\.json$/.test(lower) || /(?:^|\/)hooks\/hooks\.json$/.test(lower)) return null;
    // The project's own manifest, read only for its name and URLs (checks/own.ts), so the audit can
    // tell the repo's own MCP server and install script from third-party ones.
    if (AGENT_CONFIG_MANIFESTS.includes(lower)) return null;
    // The leak audit: ignore files (exact name, case included, as git reads them) and the head of
    // transcript-named files. Both only below the root; the sandbox refuses anything outside it.
    const name = baseOf(relPosix);
    if (name === ".gitignore") return null;
    if (TRANSCRIPT_NAME.test(name)) return null;
    return `${relPosix} is not one of the agent config files this server reads (${AGENT_CONFIG_FILES.join(", ")})`;
  },
};
