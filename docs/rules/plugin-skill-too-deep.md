# plugin-skill-too-deep

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning | several files or the folder layout | no | yes |

## What it catches

A plugin whose skills all sit more than one folder below skills/, so none load.

A plugin whose skills are all more than one folder below `skills/`. Claude Code looks at `skills/<name>/SKILL.md` and no deeper. If at least one skill loads, nothing is reported, because many repos keep drafts, translations or optional skills one level down on purpose. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: `skills/group/name/SKILL.md` wasn't loaded, and neither `claude plugin validate --strict` nor `claude plugin list` said so.

## Why it matters

Claude Code scans skills/<name>/SKILL.md and no deeper. Tested on 2.1.357: skills/group/name/SKILL.md was not loaded and nothing said so. Reported only when the plugin loads no skill at all. Needs --include config.

## Bad example

```
skills/discovery/keyword-research/SKILL.md
skills/reporting/monthly/SKILL.md
```

## Good example

```json
{ "name": "seo", "skills": ["./skills/discovery", "./skills/reporting"] }
```

## How to fix

Move each skill up to `skills/<name>/`, or list the group folders under `skills` in `plugin.json`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line plugin-skill-too-deep -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file plugin-skill-too-deep -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "plugin-skill-too-deep": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Plugin manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/plugin-skill-too-deep.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
