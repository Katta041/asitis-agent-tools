## Catches
A `.md` file sitting directly in a skills folder (`.claude/skills/review.md`, `.agents/skills/commit.md`, and the same under `.github`, `.cursor`, `.gemini`, `.codex`, `.kiro` and `.opencode`). Every tool that reads skills looks for `<skills folder>/<name>/SKILL.md` ([Claude Code skills docs](https://code.claude.com/docs/en/skills), [Agent Skills spec](https://agentskills.io/specification)). I checked it with Claude Code 2.1.355 on 23 Dec 2026: a loose `.claude/skills/flatskill.md` with valid frontmatter never showed up in the session's skill list.

Not reported: `README.md`, `index.md` and other folder docs, names in capitals (`CATALOG.md`), names starting with `_`, a file another steering file mentions by name (a shared page skills link to), and anything under test, fixture, example or template folders. In the 23 Dec scan of the top 1,000 repos, 14 repos had one, monkeytype, bun and mlflow among them.

## Bad
```text
.claude/skills/review.md
```

## Good
```text
.claude/skills/review/SKILL.md
```
With `name: review` and a `description` in its frontmatter.

## Fix
Move the file to `<skills folder>/<name>/SKILL.md` and give it `name` and `description` frontmatter. If it's really a slash command, `.claude/commands/<name>.md` still works in Claude Code.
