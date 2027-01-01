# missing-applyTo

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | one file | no | yes |

## What it catches

Copilot instructions file has neither applyTo nor description.

A Copilot `*.instructions.md` file with neither `applyTo` nor `description` in its frontmatter, or with no frontmatter at all. Checked in `.github/instructions/`, and in any other `instructions/` folder that isn't inside a skill, template or example folder. When the frontmatter can't be read but has one of the two keys, only the frontmatter error is reported.

## Why it matters

Copilot CLI 1.0.129 sends such a file whole in every session (tested). VS Code's docs say there is no default pattern, so it isn't applied by itself there, and its older Local harness uses it only when you attach it by hand.

## Bad example

```markdown
# Testing conventions

- Use Vitest, not Jest.
- One `describe` per exported function.
```
Saved as `.github/instructions/testing.instructions.md`. Copilot CLI 1.0.129 sends a file like this whole in every session (tested headless on macOS, 31 December 2026). VS Code's docs say there is no default pattern, and its older Local harness only uses the file when a person attaches it to a chat by hand. So the same file is always on in one Copilot product and may never apply in another.

## Good example

```markdown
---
applyTo: "**/*.test.ts"
description: Testing conventions for the Vitest suites
---

# Testing conventions

- Use Vitest, not Jest.
- One `describe` per exported function.
```

## How to fix

Add `applyTo` with a glob relative to the workspace root (`**` for every file) so every Copilot product does the same thing with it, and a `description` so the older Local harness in VS Code can pick the file up when the task matches. A `description` alone passes this check, but Copilot's docs only describe matching by `applyTo`, and Copilot CLI still sends such a file in every session.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line missing-applyTo -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file missing-applyTo -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "missing-applyTo": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[VS Code docs: Custom instructions](https://code.visualstudio.com/docs/agent-customization/custom-instructions), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/missing-applyTo.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
