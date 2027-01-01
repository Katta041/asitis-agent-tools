// Plugin and marketplace manifests that load nothing or don't install (0.4.16). Checks in
// checks/plugin-manifest.ts. Docs read and behaviour tested on Claude Code 2.1.357, 23 December 2026.
// All of them need include "config".

import { rule, SRC, type RuleMeta } from "./types.js";

const MARKETPLACE_REF = "https://code.claude.com/docs/en/plugins/marketplace-reference";
const CREATE_MARKETPLACE = "https://code.claude.com/docs/en/plugins/create-marketplace";
const LOADING = "https://code.claude.com/docs/en/plugins/loading";

export const PLUGIN_MANIFEST_RULES: RuleMeta[] = [
  rule({
    id: "plugin-source-missing",
    category: "config",
    defaultSeverity: "error",
    scope: "project",
    summary: "A marketplace entry points at a folder that isn't in the repo, or in a form that can't install",
    why: "claude plugin install fails for that entry (\"Source path does not exist\"), and claude plugin validate --strict passes it: the docs say so and it was tested on 2.1.357. Codex skips the entry. Needs --include config.",
    source: CREATE_MARKETPLACE,
    severityVaries: "a warning when the folder is there under another case, which works on macOS and Windows and fails on Linux",
  }),
  rule({
    id: "plugin-path-missing",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A skills, commands, agents, hooks or mcpServers path in a plugin manifest doesn't load",
    why: "Tested on 2.1.357: a path without \"./\", an agents entry that isn't a .md file, or a hooks or mcpServers path that isn't a .json file, makes Claude Code refuse the whole plugin. A missing path, or one that leaves the plugin's folder, is dropped and the plugin shows as partly loaded. Codex drops a path it can't use with only a log line. Needs --include config.",
    source: SRC.pluginManifest,
    severityVaries: "an error when the whole plugin is refused",
  }),
  rule({
    id: "plugin-component-misplaced",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "Skills, commands, agents or hooks inside .claude-plugin/, where they are not loaded",
    why: "Only the manifest belongs in .claude-plugin/; every other plugin file goes at the plugin's root. Tested on 2.1.357: such a plugin installs, shows as loaded and has none of them, and claude plugin validate --strict passes. Needs --include config.",
    source: SRC.pluginManifest,
  }),
  rule({
    id: "plugin-loads-nothing",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A plugin with nothing in it that Claude Code loads",
    why: "The folder has no skills, commands, agents, hooks or servers in the standard places and the manifest names none. Tested on 2.1.357: it installs, shows as enabled and has 0 of everything, and claude plugin validate --strict passes. Needs --include config.",
    source: SRC.pluginManifest,
  }),
  rule({
    id: "plugin-skill-too-deep",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A plugin whose skills all sit more than one folder below skills/, so none load",
    why: "Claude Code scans skills/<name>/SKILL.md and no deeper. Tested on 2.1.357: skills/group/name/SKILL.md was not loaded and nothing said so. Reported only when the plugin loads no skill at all. Needs --include config.",
    source: SRC.pluginManifest,
  }),
  rule({
    id: "plugin-script-path",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A plugin hook or MCP server runs its script by a path that breaks once installed",
    why: "Hooks and stdio servers start in the user's project folder, so a relative path to a file the plugin ships isn't found (tested on 2.1.357: \"No such file or directory\", \"Cannot find module\"). ${CLAUDE_PLUGIN_ROOT}/../x isn't there either, because only the plugin's folder is copied on install. Needs --include config.",
    source: LOADING,
  }),
  rule({
    id: "plugin-script-missing",
    category: "config",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A plugin's MCP server or hook uses a ${CLAUDE_PLUGIN_ROOT} file that isn't in the plugin",
    why: "The server never starts or the hook fails each time, and claude plugin validate --strict passes it (tested on 2.1.357). Scripts named in hooks/hooks.json are hook-script-missing. Needs --include config.",
    source: SRC.pluginManifest,
  }),
  rule({
    id: "plugin-name-mismatch",
    category: "config",
    defaultSeverity: "note",
    scope: "project",
    summary: "A marketplace entry and the plugin's own plugin.json use different names",
    why: "People install by the entry's name and get skills and commands under the manifest's name. Installing by the manifest's name fails with \"not found in marketplace\". The docs list this as one of the two main causes of failed installs. claude plugin validate doesn't report it. Needs --include config.",
    source: MARKETPLACE_REF,
  }),
];
