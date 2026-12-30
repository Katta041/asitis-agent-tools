## Catches
A Copilot `*.instructions.md` file with neither `applyTo` nor `description` in its frontmatter, or with no frontmatter at all. Checked in `.github/instructions/`, and in any other `instructions/` folder that isn't inside a skill, template or example folder. When the frontmatter can't be read but has one of the two keys, only the frontmatter error is reported.

## Bad
```markdown
# Testing conventions

- Use Vitest, not Jest.
- One `describe` per exported function.
```
Saved as `.github/instructions/testing.instructions.md`. Copilot's docs don't say when a file like this loads, and VS Code's older Local harness only uses it when a person attaches it to a chat by hand, so don't count on the conventions being applied.

## Good
```markdown
---
applyTo: "**/*.test.ts"
description: Testing conventions for the Vitest suites
---

# Testing conventions

- Use Vitest, not Jest.
- One `describe` per exported function.
```

## Fix
Add `applyTo` with a glob relative to the workspace root (`**` for every file) so the instructions attach when matching files are edited, and a `description` so the older Local harness in VS Code can pick the file up when the task matches. A `description` alone passes this check, but Copilot's docs only describe matching by `applyTo`.
