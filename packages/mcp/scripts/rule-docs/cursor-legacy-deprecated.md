## Catches
A `.cursorrules` file. Grok Build (formerly Cursor) still reads it, but its help page says "The `.cursorrules` file in your project root is legacy and will be deprecated" ([Grok Build rules help](https://docs.grok.com/build/agents-window/help/customization/rules)). A `.cursorrules` that is a symlink to `AGENTS.md` or `CLAUDE.md` isn't reported, since that's a deliberate bridge.

## Bad
```text
.cursorrules
```

## Good
```markdown
---
description: Project conventions
alwaysApply: true
---

- Use pnpm.
```
Saved as `.cursor/rules/project.mdc`.

## Fix
Move the rules into `.cursor/rules/<name>.mdc` with `alwaysApply: true`, or into `AGENTS.md`, which Grok Build also reads, then delete `.cursorrules`.
