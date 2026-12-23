# plugin-loads-nothing

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning | several files or the folder layout | no | yes |

## What it catches

A plugin with nothing in it that Claude Code loads.

A plugin whose folder has no skills, commands, agents, hooks, servers or other parts where Claude Code looks, and whose manifest names none. A plugin that only lists `dependencies` is fine. Skipped when the folder is empty (often a submodule that isn't checked out), when its component folders are gitignored, in `examples/`, and for a `plugin.json` next to a marketplace that doesn't list it. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: such a plugin passed `claude plugin validate --strict`, installed, showed as enabled, and `claude plugin details` listed 0 of everything. The usual cause is a source that points one folder too high, or a skill that isn't under `skills/`.

## Why it matters

The folder has no skills, commands, agents, hooks or servers in the standard places and the manifest names none. Tested on 2.1.357: it installs, shows as enabled and has 0 of everything, and claude plugin validate --strict passes. Needs --include config.

## Bad example

```
skills/.claude-plugin/plugin.json
skills/wren/SKILL.md
```
The plugin's folder is `skills/`, so Claude Code looks in `skills/skills/`.

## Good example

```
.claude-plugin/plugin.json
skills/wren/SKILL.md
```

## How to fix

Point the source at the folder that holds `skills/`, or name the parts in `plugin.json`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line plugin-loads-nothing -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file plugin-loads-nothing -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "plugin-loads-nothing": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Plugin manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/plugin-loads-nothing.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
