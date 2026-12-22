## Catches
A name that is not a Claude Code tool in a subagent's `tools` or `disallowedTools`, a skill or command's `allowed-tools` or `disallowed-tools`, a hook `matcher` or `if`, or a permission rule. Three kinds: the wrong case (`bash`, `read`), a tool Claude Code removed (`MultiEdit`, `LS`, `TodoRead`, `BashOutput`, `KillBash`, `TaskOutput`), and a name that is not in the tools reference at all. `Task` is fine: it was renamed to `Agent` and still works as an alias. MCP names (`mcp__...`) are not judged, except a hook matcher that is only a server name (`mcp__memory`), which matches no tool. Only files Claude Code reads are checked: `.claude/` and the folders of a Claude plugin, not skills written for other agents. Hook matchers and permission rules need `--include config`.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026): a subagent with `tools: Read, LS, MultiEdit, bash, TodoRead, BashOutput, Task, Grep` started with Read, Task and Grep only; one with `tools: read, bash` started with no tools; `allowed-tools: bash` pre-approved nothing; hook matchers `MultiEdit`, `LS`, `edit` and `mcp__memory` never fired.

## Bad
```markdown
---
name: reviewer
description: Reviews a diff.
tools: read, grep, bash
---
```
Every name is in lower case, so Claude Code drops all three and the subagent has no tools.

## Good
```markdown
---
name: reviewer
description: Reviews a diff.
tools: Read, Grep, Bash
---
```

## Fix
Use the exact names from the [tools reference](https://code.claude.com/docs/en/tools-reference): `Edit` for `MultiEdit`, `Glob` or `Bash` for `LS`, `TaskStop` for `KillBash`, `Read` on the task's output file for `BashOutput` and `TaskOutput`. In a hook matcher, `mcp__memory__.*` matches every tool of the `memory` server.
