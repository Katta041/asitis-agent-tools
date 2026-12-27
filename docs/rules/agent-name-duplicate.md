# agent-name-duplicate

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning | several files or the folder layout | no | yes |

## What it catches

Two different subagents in one .claude/agents folder share a name, so one is never loaded.

Two or more files under the same `.claude/agents` folder, subfolders included, with the same `name` and different content. Claude Code knows a subagent only by its `name`, loads one of the files and drops the rest.

Tested with `claude -p` on Claude Code 2.1.357 (27 December 2026): of `aa.md` and `zz.md`, both named `twin`, `zz.md` answered. `claude -p` printed nothing; the debug log had a `Duplicate agent name` line. The [docs](https://code.claude.com/docs/en/sub-agents) say one is loaded, without saying which, and that `/doctor` reports the clash.

Not flagged: exact copies, names that differ in case or in quoted spaces (those are two subagents), a nested `.claude/agents` that overrides one higher up, and files with no `name` or no `description`, which Claude Code doesn't load.

## Why it matters

A subagent is known only by its name field, and subfolders don't count. With two files of the same name Claude Code loads one and drops the other. claude -p says nothing about it (tested on 2.1.357); the docs say /doctor reports it. Exact copies and nested .claude/agents folders are not flagged.

## Bad example

`.claude/agents/security-reviewer.md`:
```markdown
---
name: security-reviewer
description: Finds and fixes security problems.
---
```
and `.claude/agents/team/security-reviewer.md`:
```markdown
---
name: security-reviewer
description: Reviews a diff for security problems.
---
```

## Good example

Give the second one a name of its own:
```markdown
---
name: security-diff-reviewer
description: Reviews a diff for security problems.
---
```

## How to fix

Rename one, or delete the one you don't want.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line agent-name-duplicate -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file agent-name-duplicate -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "agent-name-duplicate": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Subagents](https://code.claude.com/docs/en/sub-agents), read on 27 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/agent-name-duplicate.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
