# kiro-steering-size

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| budget | warning | several files or the folder layout | no | yes |

## What it catches

Always-included Kiro steering over 40,000 characters in one file or 100,000 in all.

Always-included Kiro steering that is too big: one file over 40,000 characters, or all of them together over 100,000. Kiro IDE, Kiro for VS Code and a Kiro CLI V3 session warn at the same limits ([Kiro steering docs](https://kiro.dev/docs/steering/), updated 21 Dec 2026). AsItIs counts the files in `.kiro/steering/` at the project root with `inclusion: always` or no `inclusion`, which is the default. `fileMatch`, `manual` and `auto` files don't count, and neither does `AGENTS.md`, since the docs say only steering files you write count and don't say whether `AGENTS.md` is one.

## Why it matters

Kiro IDE, Kiro for VS Code and a Kiro CLI V3 session warn when one always-included steering file you wrote is over 40,000 characters, or all of them together are over 100,000. Every always-included file goes into every request. AsItIs counts the .kiro/steering files at the project root with inclusion: always or no inclusion; AGENTS.md is left out, since the Kiro docs don't say it counts.

## Bad example

```markdown
# Architecture

(45,000 characters of design notes, with no frontmatter, so always included)
```

## Good example

```markdown
---
inclusion: auto
name: architecture
description: Design notes for the billing and sync services. Use when changing either.
---

# Architecture
...
```

## How to fix

Shorten the file, or switch it to `inclusion: auto` with a description (or `fileMatch` with a pattern) so it loads only when it matters. If you want to keep it as is, `kiroAgent.steering.sizeWarnings` (Kiro IDE) or `kiroExtension.steering.sizeWarnings` (Kiro for VS Code) turns Kiro's own warning off.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line kiro-steering-size -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file kiro-steering-size -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "kiro-steering-size": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[kiro.dev](https://kiro.dev/docs/steering/), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/kiro-steering-size.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
