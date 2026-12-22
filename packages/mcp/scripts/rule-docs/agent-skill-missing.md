## Catches
A subagent (`.claude/agents/*.md` or a plugin's `agents/*.md`) whose `skills` list names a skill that is not in the repo: no `SKILL.md` folder of that name, no skill with that `name`, no command of that name, and not a skill Claude Code bundles. Plugin skills written as `plugin:skill` are not checked.

`skills` preloads each skill's full content when the subagent starts. A name with nothing behind it preloads nothing, unless each user happens to have the skill in `~/.claude/skills`, so this is a note.

## Bad
```markdown
---
name: api-builder
description: Builds API endpoints.
skills: api-conventions, error-handling
---
```
with only `.claude/skills/api-conventions/SKILL.md` in the repo.

## Good
```markdown
---
name: api-builder
description: Builds API endpoints.
skills: api-conventions
---
```
or add `.claude/skills/error-handling/SKILL.md`.

## Fix
Use the skill's name (its folder name), add the missing skill, or remove the entry.
