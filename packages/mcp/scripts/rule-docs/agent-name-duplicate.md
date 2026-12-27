## Catches
Two or more files under the same `.claude/agents` folder, subfolders included, with the same `name` and different content. Claude Code knows a subagent only by its `name`, loads one of the files and drops the rest.

Tested with `claude -p` on Claude Code 2.1.357 (27 December 2026): of `aa.md` and `zz.md`, both named `twin`, `zz.md` answered. The only trace was a `Duplicate agent name` line in the debug log. The [docs](https://code.claude.com/docs/en/sub-agents) say one is loaded and don't say which, so neither does this rule.

Not flagged: exact copies, names that differ in case (those are two subagents), a nested `.claude/agents` that overrides one higher up, and files Claude Code doesn't load anyway.

## Bad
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

## Good
Give the second one a name of its own:
```markdown
---
name: security-diff-reviewer
description: Reviews a diff for security problems.
---
```

## Fix
Rename one, or delete the one you don't want.
