# plugin-script-path

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning | several files or the folder layout | no | yes |

## What it catches

A plugin hook or MCP server runs its script by a path that breaks once installed.

A hook or stdio MCP server in a Claude Code plugin that runs a file the plugin ships by a relative path, or by `${CLAUDE_PLUGIN_ROOT}/../`. Hooks and servers start in the user's project folder, and only the plugin's own folder is copied on install. Skipped when the server sets `cwd`, when an argument changes the folder (`--directory`, `--cwd`), when the hook runs `cd` first, and when the file isn't in the plugin (it may be meant for the user's project). Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026 with `claude -p`: `node ./server.js` failed with "Cannot find module" and the hook with "No such file or directory". `claude plugin validate --strict` passed both.

## Why it matters

Hooks and stdio servers start in the user's project folder, so a relative path to a file the plugin ships isn't found (tested on 2.1.357: "No such file or directory", "Cannot find module"). ${CLAUDE_PLUGIN_ROOT}/../x isn't there either, because only the plugin's folder is copied on install. Needs --include config.

## Bad example

```json
{ "mcpServers": { "db": { "command": "node", "args": ["./server.js"] } } }
```

## Good example

```json
{ "mcpServers": { "db": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/server.js"] } } }
```

## How to fix

Put `${CLAUDE_PLUGIN_ROOT}/` in front, and keep the file inside the plugin's folder.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line plugin-script-path -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file plugin-script-path -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "plugin-script-path": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/plugins/loading), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/plugin-script-path.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
