# plugin-path-missing

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning, varies (see below) | several files or the folder layout | no | yes |

Severity: an error when the whole plugin is refused.

## What it catches

A skills, commands, agents, hooks or mcpServers path in a plugin manifest doesn't load.

A `skills`, `commands`, `agents`, `hooks`, `mcpServers`, `lspServers` or `outputStyles` path in `plugin.json`, or in a marketplace entry, that can't load. Tested on Claude Code 2.1.357, 23 December 2026:

- without `./` in front, an `agents` entry that isn't a `.md` file, or a `hooks`, `mcpServers`, `lspServers` or `monitors` path that isn't a `.json` file: Claude Code refuses the whole plugin (error)
- a path that isn't there, or that leaves the plugin's folder: that part is dropped and the rest loads (warning)
- a `skills` entry that names a `SKILL.md` instead of its folder: that skill is dropped (warning)

In `.codex-plugin/plugin.json`, Codex ignores a path without `./`, with `..`, or that is just `./`, and writes that to its log only. It then uses the default folder, so I report it only when there is no default folder either. In `.cursor-plugin/plugin.json` only missing paths are reported. Skipped: gitignored paths, since a build may create them, and a `plugin.json` next to a marketplace whose plugins are all in other folders. Needs `--include config`.

`claude plugin validate` reports the `plugin.json` cases too. This rule is for repos and CI jobs without the Claude Code CLI, and for the Codex, Cursor and marketplace-entry cases it doesn't cover.

## Why it matters

Tested on 2.1.357: a path without "./", an agents entry that isn't a .md file, or a hooks or mcpServers path that isn't a .json file, makes Claude Code refuse the whole plugin. A missing path, or one that leaves the plugin's folder, is dropped and the plugin shows as partly loaded. Codex drops a path it can't use with only a log line. Needs --include config.

## Bad example

```json
{ "name": "wiki", "commands": ["commands/init.md"], "agents": "./agents/" }
```
Either line on its own stops the plugin loading.

## Good example

```json
{ "name": "wiki", "commands": ["./commands/init.md"] }
```
`agents/` is read without being listed.

## How to fix

Start each path with `./`, relative to the plugin's folder. If it names the default folder, drop the key.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line plugin-path-missing -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file plugin-path-missing -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "plugin-path-missing": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Plugin manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/plugin-path-missing.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
