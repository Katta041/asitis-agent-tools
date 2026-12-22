# cursor-legacy-deprecated

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | note | one file | no | yes |

## What it catches

.cursorrules is the legacy format.

A `.cursorrules` file. Grok Build (formerly Cursor) still reads it, but its help page says "The `.cursorrules` file in your project root is legacy and will be deprecated" ([Grok Build rules help](https://docs.grok.com/build/agents-window/help/customization/rules)). A `.cursorrules` that is a symlink to `AGENTS.md` or `CLAUDE.md` isn't reported, since that's a deliberate bridge.

## Why it matters

Grok Build (formerly Cursor) says .cursorrules is legacy and will be deprecated; move to .cursor/rules/*.mdc.

## Bad example

```text
.cursorrules
```

## Good example

```markdown
---
description: Project conventions
alwaysApply: true
---

- Use pnpm.
```
Saved as `.cursor/rules/project.mdc`.

## How to fix

Move the rules into `.cursor/rules/<name>.mdc` with `alwaysApply: true`, or into `AGENTS.md`, which Grok Build also reads, then delete `.cursorrules`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line cursor-legacy-deprecated -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file cursor-legacy-deprecated -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "cursor-legacy-deprecated": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Grok Build (formerly Cursor) help: Rules](https://docs.grok.com/build/agents-window/help/customization/rules), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/cursor-legacy-deprecated.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
