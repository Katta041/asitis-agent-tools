// Read policy for asitis sends: the files that say where an agent setup sends data.
//
// The sends tool and the asitis sends command read, inside the root only:
// - markdown and steering files (skills, commands, subagents, rules, CLAUDE.md and the like);
// - scripts (SCRIPT_EXTENSIONS), which the scan opens only inside skill and hooks folders or when a
//   hook command names them;
// - agent config files by name: MCP config (.mcp.json, mcp.json, mcp_config.json, mcp.*.json,
//   *.mcp.json), settings*.json, config.toml, hooks.json, plugin.json, kimi.plugin.json,
//   gemini-extension.json, marketplace.json and Cursor's environment.json, and Copilot CLI's
//   .copilot/mcp-config.json.
// ~/.claude.json, Claude Code's own state, is read only with the "home" grant, which only the
// asitis sends --home command passes, and only at the top of the root (the home folder). The
// scan uses its mcpServers keys and shows a project's folder name, never its path. The MCP tool
// never passes "home".
// Before this policy runs, Sandbox.openAs has refused .env*, .git, node_modules, Windows streams
// and devices, and any path that resolves outside the root.

import path from "node:path";
import type { ReadPolicy } from "../paths.js";
import { SCRIPT_EXTENSIONS } from "./skill-script.js";

/** Largest file the scan reads. Bigger ones are skipped, not cut. */
export const SENDS_MAX_BYTES = 512 * 1024;

const STEERING = new Set([".cursorrules", ".windsurfrules", ".clinerules"]);

/** True for the agent config file names the scan reads (lower case base name). */
export function sendsConfigName(lower: string): boolean {
  return (
    lower === "mcp_config.json" ||
    lower === ".mcp.json" ||
    /^(?:[\w-]+\.)?mcp(?:\.[\w-]+)?\.json$/.test(lower) ||
    /^settings(?:\.local|-[\w.-]+)?\.json$/.test(lower) ||
    ["config.toml", "hooks.json", "plugin.json", "kimi.plugin.json", "gemini-extension.json", "marketplace.json", "environment.json"].includes(lower)
  );
}

export const SENDS_POLICY: ReadPolicy = {
  readClass: "sends",
  label: "files asitis sends reads",
  maxBytes: SENDS_MAX_BYTES,
  refusal: (relPosix, ctx) => {
    const base = (relPosix.split("/").pop() ?? "").toLowerCase();
    if (base === ".claude.json") {
      return ctx.grants.has("home") && relPosix === ".claude.json" ? null : `${relPosix} is Claude Code's own state file; only asitis sends --home reads it`;
    }
    const ext = path.posix.extname(base);
    if ([".md", ".mdc", ".markdown"].includes(ext) || STEERING.has(base)) return null;
    if (SCRIPT_EXTENSIONS.has(ext)) return null;
    if (sendsConfigName(base)) return null;
    // Copilot CLI's MCP config (1.0.129 loads a project's own too), only inside a .copilot folder.
    if (base === "mcp-config.json" && /(?:^|\/)\.copilot\/mcp-config\.json$/i.test(relPosix)) return null;
    return `${relPosix} is not a file asitis sends reads (markdown, scripts and agent config files)`;
  },
};
