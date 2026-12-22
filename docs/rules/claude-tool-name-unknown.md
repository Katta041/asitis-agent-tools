# claude-tool-name-unknown

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning, varies (see below) | several files or the folder layout | no | yes |

Severity: a warning for a wrong-case name, a subagent left with no tools, a hook matcher that never matches and a deny entry that blocks nothing; a note for a removed tool (MultiEdit, LS, TodoRead) next to working ones and an unknown name in allowed-tools.

## What it catches

A name in a hook matcher, tools list, allowed-tools or permission rule is not a Claude Code tool.

A name that is not a Claude Code tool in a subagent's `tools` or `disallowedTools`, a skill or command's `allowed-tools` or `disallowed-tools`, a hook `matcher` or `if`, or a permission rule. Three kinds: the wrong case (`bash`, `read`), a tool Claude Code removed (`MultiEdit`, `LS`, `TodoRead`, `BashOutput`, `KillBash`, `TaskOutput`), and a name that is not in the tools reference at all. `Task` is fine: it was renamed to `Agent` and still works as an alias. MCP names (`mcp__...`) are not judged, except a hook matcher that is only a server name (`mcp__memory`), which matches no tool. Only files Claude Code reads are checked: `.claude/` and the folders of a Claude plugin, not skills written for other agents. Hook matchers and permission rules need `--include config`.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026): a subagent with `tools: Read, LS, MultiEdit, bash, TodoRead, BashOutput, Task, Grep` started with Read, Task and Grep only; one with `tools: read, bash` started with no tools; `allowed-tools: bash` pre-approved nothing; hook matchers `MultiEdit`, `LS`, `edit` and `mcp__memory` never fired.

## Why it matters

Tool names are case-sensitive and Claude Code drops names it does not know. Tested on 2.1.355: a subagent with tools "read, bash" started with no tools, skill allowed-tools: bash pre-approved nothing, and hook matchers MultiEdit, LS and edit never fired. Only files Claude Code reads are checked (.claude/ and Claude plugins).

## Bad example

```markdown
---
name: reviewer
description: Reviews a diff.
tools: read, grep, bash
---
```
Every name is in lower case, so Claude Code drops all three and the subagent has no tools.

## Good example

```markdown
---
name: reviewer
description: Reviews a diff.
tools: Read, Grep, Bash
---
```

## How to fix

Use the exact names from the [tools reference](https://code.claude.com/docs/en/tools-reference): `Edit` for `MultiEdit`, `Glob` or `Bash` for `LS`, `TaskStop` for `KillBash`, `Read` on the task's output file for `BashOutput` and `TaskOutput`. In a hook matcher, `mcp__memory__.*` matches every tool of the `memory` server.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line claude-tool-name-unknown -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file claude-tool-name-unknown -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "claude-tool-name-unknown": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/tools-reference), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/claude-tool-name-unknown.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
