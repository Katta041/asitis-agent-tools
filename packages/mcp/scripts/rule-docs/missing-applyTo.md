## Catches
A Copilot `*.instructions.md` file with neither `applyTo` nor `description` in its frontmatter, or with no frontmatter at all. Checked in `.github/instructions/`, and in any other `instructions/` folder that isn't inside a skill, template or example folder. When the frontmatter can't be read but has one of the two keys, only the frontmatter error is reported.

## Bad
```markdown
# Testing conventions

- Use Vitest, not Jest.
- One `describe` per exported function.
```
Saved as `.github/instructions/testing.instructions.md`. Copilot CLI 1.0.129 sends a file like this whole in every session (tested headless on macOS, 31 December 2026). VS Code's docs say there is no default pattern, and its older Local harness only uses the file when a person attaches it to a chat by hand. So the same file is always on in one Copilot product and may never apply in another.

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
Add `applyTo` with a glob relative to the workspace root (`**` for every file) so every Copilot product does the same thing with it, and a `description` so the older Local harness in VS Code can pick the file up when the task matches. A `description` alone passes this check, but Copilot's docs only describe matching by `applyTo`, and Copilot CLI still sends such a file in every session.
