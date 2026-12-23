# plugin-script-missing

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning | several files or the folder layout | no | yes |

## What it catches

A plugin's MCP server or hook uses a ${CLAUDE_PLUGIN_ROOT} file that isn't in the plugin.

A `${CLAUDE_PLUGIN_ROOT}/...` script used by a plugin's MCP server, or by hooks written in `plugin.json` or a file it names, that isn't in the plugin. Scripts from the standard `hooks/hooks.json` are reported by [hook-script-missing](hook-script-missing.md). Gitignored files and anything under `dist/`, `build/`, `bin/` or `node_modules/` are skipped. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: `claude plugin validate --strict` passed it and the server failed to start.

## Why it matters

The server never starts or the hook fails each time, and claude plugin validate --strict passes it (tested on 2.1.357). Scripts named in hooks/hooks.json are hook-script-missing. Needs --include config.

## Bad example

```json
{ "mcpServers": { "db": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/mcp/index.js"] } } }
```
The file is in `.claude-plugin/mcp/index.js`.

## Good example

```json
{ "mcpServers": { "db": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/.claude-plugin/mcp/index.js"] } } }
```

## How to fix

Commit the script, or fix the path. It counts from the plugin's folder, not from `.claude-plugin/`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line plugin-script-missing -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file plugin-script-missing -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "plugin-script-missing": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Plugin manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/plugin-script-missing.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
