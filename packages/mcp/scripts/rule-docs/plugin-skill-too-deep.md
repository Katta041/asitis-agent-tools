## Catches
A plugin whose skills are all more than one folder below `skills/`. Claude Code looks at `skills/<name>/SKILL.md` and no deeper. If at least one skill loads, nothing is reported, because many repos keep drafts, translations or optional skills one level down on purpose. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: `skills/group/name/SKILL.md` wasn't loaded, and neither `claude plugin validate --strict` nor `claude plugin list` said so.

## Bad
```
skills/discovery/keyword-research/SKILL.md
skills/reporting/monthly/SKILL.md
```

## Good
```json
{ "name": "seo", "skills": ["./skills/discovery", "./skills/reporting"] }
```

## Fix
Move each skill up to `skills/<name>/`, or list the group folders under `skills` in `plugin.json`.
