# empty-instructions

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | note | one file | no | yes |

## What it catches

Instruction file is empty or whitespace.

A `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` or `.github/copilot-instructions.md` that is empty or only whitespace. Codex keeps an AGENTS.md only when its trimmed text isn't empty (`codex-rs/core/src/agents_md.rs`), and the other tools load nothing useful. Files in example, template and fixture folders are skipped.

## Why it matters

Codex skips empty files and Claude Code adds nothing.

## Bad example

```text
AGENTS.md   (0 bytes)
```

## Good example

```markdown
# Project

- Install with pnpm.
- Run pnpm test before you commit.
```

## How to fix

Write the instructions, or delete the file.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line empty-instructions -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file empty-instructions -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "empty-instructions": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Codex docs: AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/empty-instructions.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
