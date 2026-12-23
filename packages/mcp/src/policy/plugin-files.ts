// Read policy for plugin and marketplace manifests, and the hook and MCP files a plugin ships
// (checks/plugin-manifest.ts). Only with include "config". A manifest can name its own hook and MCP
// files, so besides the standard names any .json in a hooks/ folder, and any .json with "mcp" or
// "hooks" in its name, is allowed; the check opens only the ones a plugin's manifest declares. A class
// of its own, so that agent-config still refuses a nested .mcp.json. Up to 1 MB each. A finding quotes
// names, paths and the script a command runs, never an env value or a header.

import type { ReadPolicy } from "../paths.js";

const MANIFEST = /(?:^|\/)(?:\.(?:claude|codex|cursor)-plugin\/(?:plugin|marketplace)|\.agents\/plugins\/marketplace)\.json$/;
const PART = /(?:^|\/)(?:hooks\/[^/]+|[^/]*(?:mcp|hooks)[^/]*)\.json$/i;

export const PLUGIN_FILES_POLICY: ReadPolicy = {
  readClass: "plugin-files",
  label: "plugin manifests and the hook and MCP files they load",
  maxBytes: 1024 * 1024,
  refusal: (relPosix, ctx) => {
    if (!MANIFEST.test(relPosix) && !PART.test(relPosix)) return `${relPosix} is not a plugin manifest, or a hook or MCP file of a plugin`;
    if (!ctx.grants.has("config") && !ctx.grants.has("config-local")) return `${relPosix} is read only with include "config"`;
    return null;
  },
};
