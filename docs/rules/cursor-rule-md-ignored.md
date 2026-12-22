# cursor-rule-md-ignored

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | one file | no | yes |

## What it catches

Plain .md file in .cursor/rules: Agents Window ignores it, Terminal UI always loads it.

A plain `.md` file sitting directly in `.cursor/rules/`. Cursor is now Grok Build, and its two surfaces read that folder differently. The Agents Window (the desktop app) reads only `.mdc` rules there and ignores a `.md` file. The Terminal UI loads the same `.md` file in full in every session, with any frontmatter (`globs`, `alwaysApply`, `description`) stripped rather than applied ([Grok Build rules docs](https://docs.grok.com/build/agents-window/rules), [Terminal UI project rules](https://docs.grok.com/build/features/project-rules)). So the file is either missing or always on, depending on who runs it.

A `.md` file in `.grok/rules/` is not reported: that folder is the Terminal UI's own.

## Why it matters

Grok Build (formerly Cursor) reads two ways. The Agents Window reads only .mdc files in .cursor/rules and ignores a .md file there. The Terminal UI loads that .md file in full every session with its frontmatter stripped, so globs, description and alwaysApply do nothing.

## Bad example

```markdown
---
globs: src/api/**/*.ts
alwaysApply: false
---

Validate every request body with zod.
```
Saved as `.cursor/rules/api.md`. The Agents Window never applies it, and the Terminal UI applies it to every session, not only to files under `src/api`.

## Good example

```markdown
---
globs: src/api/**/*.ts
alwaysApply: false
---

Validate every request body with zod.
```
Saved as `.cursor/rules/api.mdc`. Both surfaces read it by its frontmatter.

## How to fix

Rename the file to `.mdc` so both surfaces treat it as a rule with a type. If it is plain project-wide guidance with no frontmatter, move it into `AGENTS.md`, which both surfaces read.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line cursor-rule-md-ignored -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file cursor-rule-md-ignored -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "cursor-rule-md-ignored": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Grok Build (formerly Cursor) docs: Rules](https://docs.grok.com/build/agents-window/rules), read on 22 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/cursor-rule-md-ignored.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
