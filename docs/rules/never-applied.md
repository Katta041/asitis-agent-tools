# never-applied

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning, varies (see below) | one file | no | yes |

Severity: warning; a note for a Cursor rule that another loaded file tells the agent to read, or that says it is for when you ask for it.

## What it catches

A Cursor rule or Kiro steering file has nothing that makes it load.

A Cursor `.mdc` rule with frontmatter that sets none of `alwaysApply: true`, `globs` or `description`. Cursor is now Grok Build: its Agents Window includes such a rule only when someone @-mentions it in chat, and its Terminal UI doesn't load it at all ([Grok Build rules docs](https://docs.grok.com/build/agents-window/rules)).

Also a Kiro steering file (`.kiro/steering/*.md`) with `inclusion: fileMatch` and no `fileMatchPattern`. Kiro loads a fileMatch file only for files matching the pattern ([Kiro steering docs](https://kiro.dev/docs/steering/)), so without one it never loads by itself.

A Cursor rule is a note when it is loaded another way on purpose: a rule or an AGENTS.md that does load tells the agent to load rules and names this one, or its opening lines say it is for when the user asks for it. It stays a warning when the file that names it never loads itself, only lists it, or says it loads automatically.

## Why it matters

A Cursor rule with no alwaysApply, globs or description applies only when you @-mention it. A Kiro steering file with inclusion: fileMatch and no fileMatchPattern has no file to match. Either is rarely what the author meant.

## Bad example

```markdown
---
description:
globs:
alwaysApply: false
---

Use the repository pattern for all database access.
```
This is the template Cursor creates for a new rule, saved without filling it in. The rule looks active in the rules list, but Cursor never loads it on its own.

## Good example

```markdown
---
description: Database access conventions
globs: src/db/**/*.ts
alwaysApply: false
---

Use the repository pattern for all database access.
```

For Kiro:
```markdown
---
inclusion: fileMatch
fileMatchPattern: "src/db/**/*.ts"
---

Use the repository pattern for all database access.
```

## How to fix

Choose how the rule should load. `alwaysApply: true` puts it in every chat. `globs` attaches it when a matching file is in context. `description` lets the agent pull it in when the task matches. Leaving all three empty only makes sense for a rule you always @-mention by hand.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line never-applied -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file never-applied -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "never-applied": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Grok Build (formerly Cursor) docs: Rules](https://docs.grok.com/build/agents-window/rules), read on 22 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/never-applied.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
