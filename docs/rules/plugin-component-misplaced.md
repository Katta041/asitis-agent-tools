# plugin-component-misplaced

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning | several files or the folder layout | no | yes |

## What it catches

Skills, commands, agents or hooks inside .claude-plugin/, where they are not loaded.

Skills, commands, agents, output styles, `hooks/hooks.json` or `.mcp.json` inside `.claude-plugin/`. Claude Code reads only the manifest there. A file is skipped when the manifest names it, or when the same file is also in the right place. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: a plugin laid out this way passed `claude plugin validate --strict`, installed, showed as enabled and had none of the files.

## Why it matters

Only the manifest belongs in .claude-plugin/; every other plugin file goes at the plugin's root. Tested on 2.1.357: such a plugin installs, shows as loaded and has none of them, and claude plugin validate --strict passes. Needs --include config.

## Bad example

```
my-plugin/.claude-plugin/plugin.json
my-plugin/.claude-plugin/commands/deploy.md
```

## Good example

```
my-plugin/.claude-plugin/plugin.json
my-plugin/commands/deploy.md
```

## How to fix

Move the folders up one level, next to `.claude-plugin/`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line plugin-component-misplaced -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file plugin-component-misplaced -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "plugin-component-misplaced": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Plugin manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/plugin-component-misplaced.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
