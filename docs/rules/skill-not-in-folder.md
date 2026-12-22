# skill-not-in-folder

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | several files or the folder layout | no | yes |

## What it catches

A loose .md file in a skills folder, which no tool loads as a skill.

A `.md` file sitting directly in a skills folder (`.claude/skills/review.md`, `.agents/skills/commit.md`, and the same under `.github`, `.cursor`, `.gemini`, `.codex`, `.kiro` and `.opencode`). Every tool that reads skills looks for `<skills folder>/<name>/SKILL.md` ([Claude Code skills docs](https://code.claude.com/docs/en/skills), [Agent Skills spec](https://agentskills.io/specification)). I checked it with Claude Code 2.1.355 on 23 Dec 2026: a loose `.claude/skills/flatskill.md` with valid frontmatter never showed up in the session's skill list.

Not reported: `README.md`, `index.md` and other folder docs, names in capitals (`CATALOG.md`), names starting with `_`, a file another steering file mentions by name (a shared page skills link to), and anything under test, fixture, example or template folders. In the 23 Dec scan of the top 1,000 repos, 14 repos had one, monkeytype, bun and mlflow among them.

## Why it matters

Skills load from <skills folder>/<name>/SKILL.md only. A file like .claude/skills/review.md is never listed as a skill (tested with Claude Code 2.1.355), so its instructions never reach the agent.

## Bad example

```text
.claude/skills/review.md
```

## Good example

```text
.claude/skills/review/SKILL.md
```
With `name: review` and a `description` in its frontmatter.

## How to fix

Move the file to `<skills folder>/<name>/SKILL.md` and give it `name` and `description` frontmatter. If it's really a slash command, `.claude/commands/<name>.md` still works in Claude Code.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line skill-not-in-folder -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file skill-not-in-folder -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "skill-not-in-folder": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Skills](https://code.claude.com/docs/en/skills), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/skill-not-in-folder.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
