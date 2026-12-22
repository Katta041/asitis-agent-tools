## Catches
A VS Code prompt file (`*.prompt.md`) with a `mode` key in its frontmatter. The [prompt files docs](https://code.visualstudio.com/docs/agent-customization/prompt-files) list `agent`, not `mode`. VS Code's own validator (`promptValidator.ts`, December 2026) still reads `mode` when `agent` is missing and marks it "The 'mode' attribute has been deprecated. Please rename it to 'agent'." When both are set, `agent` wins and `mode` does nothing. It still works, so this is a note.

## Bad
```markdown
---
description: Cherry-pick a fix
mode: agent
---
```

## Good
```markdown
---
description: Cherry-pick a fix
agent: agent
---
```

## Fix
Rename `mode` to `agent` and keep the value. If `agent` is already there, delete the `mode` line.
