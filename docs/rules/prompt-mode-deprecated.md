# prompt-mode-deprecated

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | note | one file | no | yes |

## What it catches

Prompt file uses mode.

A VS Code prompt file (`*.prompt.md`) with a `mode` key in its frontmatter. The [prompt files docs](https://code.visualstudio.com/docs/agent-customization/prompt-files) list `agent`, not `mode`. VS Code's own validator (`promptValidator.ts`, December 2026) still reads `mode` when `agent` is missing and marks it "The 'mode' attribute has been deprecated. Please rename it to 'agent'." When both are set, `agent` wins and `mode` does nothing. It still works, so this is a note.

## Why it matters

mode is no longer documented; use agent. VS Code still reads mode when agent is missing, and marks it deprecated.

## Bad example

```markdown
---
description: Cherry-pick a fix
mode: agent
---
```

## Good example

```markdown
---
description: Cherry-pick a fix
agent: agent
---
```

## How to fix

Rename `mode` to `agent` and keep the value. If `agent` is already there, delete the `mode` line.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line prompt-mode-deprecated -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file prompt-mode-deprecated -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "prompt-mode-deprecated": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[VS Code docs: Prompt files](https://code.visualstudio.com/docs/agent-customization/prompt-files), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/prompt-mode-deprecated.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
