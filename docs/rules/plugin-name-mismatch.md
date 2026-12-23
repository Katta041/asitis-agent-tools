# plugin-name-mismatch

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | note | several files or the folder layout | no | yes |

## What it catches

A marketplace entry and the plugin's own plugin.json use different names.

A marketplace entry whose `name` differs from the `name` in the plugin's own `plugin.json`. Skipped when another entry in the same marketplace lists the folder under its own name. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: the plugin installs under the entry's name, its skills and commands are namespaced with the manifest's name, and installing by the manifest's name fails with "not found in marketplace". `claude plugin validate --strict` passes it.

## Why it matters

People install by the entry's name and get skills and commands under the manifest's name. Installing by the manifest's name fails with "not found in marketplace". The docs list this as one of the two main causes of failed installs. claude plugin validate doesn't report it. Needs --include config.

## Bad example

```json
{ "plugins": [{ "name": "self-improving-agent", "source": "./plugins/si" }] }
```
with `"name": "si"` in `plugins/si/.claude-plugin/plugin.json`.

## Good example

```json
{ "plugins": [{ "name": "si", "source": "./plugins/si" }] }
```

## How to fix

Use one name in both files. Changing the entry's name breaks existing installs, so for a published plugin it can be better to leave it.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line plugin-name-mismatch -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file plugin-name-mismatch -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "plugin-name-mismatch": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/plugins/marketplace-reference), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/plugin-name-mismatch.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
