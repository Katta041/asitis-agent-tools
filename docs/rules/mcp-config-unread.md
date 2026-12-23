# mcp-config-unread

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning, varies (see below) | several files or the folder layout | no | yes |

Severity: a note when the root has a .mcp.json as well.

## What it catches

An MCP config in .claude/, where Claude Code does not look.

A `.claude/mcp.json` or `.claude/.mcp.json` with a server in it. Claude Code reads project servers from [`.mcp.json` at the project root](https://code.claude.com/docs/en/mcp), next to `.claude/`, not inside it. With both files in place and no root `.mcp.json`, Claude Code 2.1.357 started no server and printed nothing (23 December 2026).

It is a note when the root has a `.mcp.json` as well. Needs `--include config`.

## Why it matters

Project servers load from .mcp.json at the root. With the same file at .claude/mcp.json or .claude/.mcp.json, Claude Code 2.1.357 started no server and printed nothing.

## Bad example

```text
.claude/mcp.json
.claude/settings.json
```

## Good example

```text
.claude/settings.json
.mcp.json
```

## How to fix

`git mv .claude/mcp.json .mcp.json`. If a script starts Claude Code with `--mcp-config .claude/mcp.json`, the file works there; turn the rule off for the repo in `.asitisrc.json`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line mcp-config-unread -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file mcp-config-unread -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "mcp-config-unread": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/mcp), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/mcp-config-unread.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
