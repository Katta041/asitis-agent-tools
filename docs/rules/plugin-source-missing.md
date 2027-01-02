# plugin-source-missing

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | error, varies (see below) | several files or the folder layout | no | yes |

Severity: a warning when the folder is there under another case, which works on macOS and Windows and fails on Linux.

## What it catches

A marketplace entry points at a folder that isn't in the repo, or in a form that can't install.

A plugin entry in `marketplace.json` whose `source` is a folder that isn't in the repo, a path with `..`, or a path without `./`. A bare name is fine when `metadata.pluginRoot` is set, and that is the only form it applies to: `"./p"` with a `pluginRoot` still means `./p`. Remote sources (`github`, `url`, `npm`), submodules and gitignored folders are skipped. Also reads Codex's `.agents/plugins/marketplace.json` and `.cursor-plugin/marketplace.json`. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: `claude plugin validate --strict` passed a marketplace with a missing folder, and `claude plugin install` then failed with "Source path does not exist". Codex skips the entry and lists the others.

When the folder exists under another case (`./Plugins/p` for `plugins/p`) it's a warning: the install works on macOS and Windows and fails on Linux.

## Why it matters

claude plugin install fails for that entry ("Source path does not exist"), and claude plugin validate --strict passes it: the docs say so and it was tested on 2.1.357. Codex skips the entry. Needs --include config.

## Bad example

```json
{ "metadata": { "pluginRoot": "./plugins" }, "plugins": [{ "name": "sso", "source": "./sso" }] }
```
The plugin is in `plugins/sso`, so this looks for `./sso` and the install fails.

## Good example

```json
{ "plugins": [{ "name": "sso", "source": "./plugins/sso" }] }
```

## How to fix

Write the path from the folder that holds `.claude-plugin/`, starting with `./`. Remove entries for plugins you've deleted.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line plugin-source-missing -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file plugin-source-missing -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "plugin-source-missing": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/plugins/create-marketplace), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/plugin-source-missing.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
