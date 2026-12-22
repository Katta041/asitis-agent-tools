# agent-skill-missing

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | note | several files or the folder layout | no | yes |

## What it catches

A subagent's skills list names a skill this repo does not have.

A subagent (`.claude/agents/*.md` or a plugin's `agents/*.md`) whose `skills` list names a skill that is not in the repo: no `SKILL.md` folder of that name, no skill with that `name`, no command of that name, and not a skill Claude Code bundles. Plugin skills written as `plugin:skill` are not checked.

`skills` preloads each skill's full content when the subagent starts. A name with nothing behind it preloads nothing, unless each user happens to have the skill in `~/.claude/skills`, so this is a note.

## Why it matters

skills preloads each named skill's content when the subagent starts. A name with no skill behind it preloads nothing, unless every user has that skill installed themselves. Plugin skills (with a colon) and Claude Code's bundled skills are not flagged.

## Bad example

```markdown
---
name: api-builder
description: Builds API endpoints.
skills: api-conventions, error-handling
---
```
with only `.claude/skills/api-conventions/SKILL.md` in the repo.

## Good example

```markdown
---
name: api-builder
description: Builds API endpoints.
skills: api-conventions
---
```
or add `.claude/skills/error-handling/SKILL.md`.

## How to fix

Use the skill's name (its folder name), add the missing skill, or remove the entry.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line agent-skill-missing -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file agent-skill-missing -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "agent-skill-missing": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Subagents](https://code.claude.com/docs/en/sub-agents), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/agent-skill-missing.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
