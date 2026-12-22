# skill-filename-case

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | several files or the folder layout | no | yes |

## What it catches

SKILL.md is not spelled in upper case.

A skill file named `skill.md`, `Skill.md` or any spelling other than `SKILL.md`, inside a `skills/<name>/` folder. Tools find the skill by joining the exact name `SKILL.md` to the folder. On macOS and Windows file names ignore case, so it still loads there; on Linux it doesn't. I tested it with Claude Code 2.1.355 on 23 Dec 2026: `.claude/skills/lowerskill/skill.md` was listed as a skill on the normal macOS disk and missing on a case-sensitive disk image. So the skill works for the author and quietly disappears in CI, cloud agents and Linux dev boxes.

## Why it matters

Tools look for SKILL.md by its exact name. skill.md loads on macOS and Windows, where file names ignore case, and is skipped on Linux, CI and cloud sandboxes (tested with Claude Code 2.1.355).

## Bad example

```text
.claude/skills/pr-sheriff/skill.md
```

## Good example

```text
.claude/skills/pr-sheriff/SKILL.md
```

## How to fix

`git mv .claude/skills/pr-sheriff/skill.md .claude/skills/pr-sheriff/SKILL.md`. Git handles a case-only rename on macOS this way.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line skill-filename-case -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file skill-filename-case -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "skill-filename-case": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Skills](https://code.claude.com/docs/en/skills), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/skill-filename-case.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
