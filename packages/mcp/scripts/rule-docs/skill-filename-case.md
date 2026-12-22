## Catches
A skill file named `skill.md`, `Skill.md` or any spelling other than `SKILL.md`, inside a `skills/<name>/` folder. Tools find the skill by joining the exact name `SKILL.md` to the folder. On macOS and Windows file names ignore case, so it still loads there; on Linux it doesn't. I tested it with Claude Code 2.1.355 on 23 Dec 2026: `.claude/skills/lowerskill/skill.md` was listed as a skill on the normal macOS disk and missing on a case-sensitive disk image. So the skill works for the author and quietly disappears in CI, cloud agents and Linux dev boxes.

## Bad
```text
.claude/skills/pr-sheriff/skill.md
```

## Good
```text
.claude/skills/pr-sheriff/SKILL.md
```

## Fix
`git mv .claude/skills/pr-sheriff/skill.md .claude/skills/pr-sheriff/SKILL.md`. Git handles a case-only rename on macOS this way.
