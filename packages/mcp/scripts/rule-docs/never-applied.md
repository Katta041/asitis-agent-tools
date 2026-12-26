## Catches
A Cursor `.mdc` rule with frontmatter that sets none of `alwaysApply: true`, `globs` or `description`. Cursor is now Grok Build: its Agents Window includes such a rule only when someone @-mentions it in chat, and its Terminal UI doesn't load it at all ([Grok Build rules docs](https://docs.grok.com/build/agents-window/rules)).

Also a Kiro steering file (`.kiro/steering/*.md`) with `inclusion: fileMatch` and no `fileMatchPattern`. Kiro loads a fileMatch file only for files matching the pattern ([Kiro steering docs](https://kiro.dev/docs/steering/)), so without one it never loads by itself.

A Cursor rule is a note when it is loaded another way on purpose: a rule or an AGENTS.md that does load tells the agent to load rules and names this one, or its opening lines say it is for when the user asks for it. It stays a warning when the file that names it never loads itself, only lists it, or says it loads automatically.

## Bad
```markdown
---
description:
globs:
alwaysApply: false
---

Use the repository pattern for all database access.
```
This is the template Cursor creates for a new rule, saved without filling it in. The rule looks active in the rules list, but Cursor never loads it on its own.

## Good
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

## Fix
Choose how the rule should load. `alwaysApply: true` puts it in every chat. `globs` attaches it when a matching file is in context. `description` lets the agent pull it in when the task matches. Leaving all three empty only makes sense for a rule you always @-mention by hand.
