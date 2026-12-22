## Catches
A plain `.md` file sitting directly in `.cursor/rules/`. Cursor is now Grok Build, and its two surfaces read that folder differently. The Agents Window (the desktop app) reads only `.mdc` rules there and ignores a `.md` file. The Terminal UI loads the same `.md` file in full in every session, with any frontmatter (`globs`, `alwaysApply`, `description`) stripped rather than applied ([Grok Build rules docs](https://docs.grok.com/build/agents-window/rules), [Terminal UI project rules](https://docs.grok.com/build/features/project-rules)). So the file is either missing or always on, depending on who runs it.

A `.md` file in `.grok/rules/` is not reported: that folder is the Terminal UI's own.

## Bad
```markdown
---
globs: src/api/**/*.ts
alwaysApply: false
---

Validate every request body with zod.
```
Saved as `.cursor/rules/api.md`. The Agents Window never applies it, and the Terminal UI applies it to every session, not only to files under `src/api`.

## Good
```markdown
---
globs: src/api/**/*.ts
alwaysApply: false
---

Validate every request body with zod.
```
Saved as `.cursor/rules/api.mdc`. Both surfaces read it by its frontmatter.

## Fix
Rename the file to `.mdc` so both surfaces treat it as a rule with a type. If it is plain project-wide guidance with no frontmatter, move it into `AGENTS.md`, which both surfaces read.
