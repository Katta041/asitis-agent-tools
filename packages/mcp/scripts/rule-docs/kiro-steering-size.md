## Catches
Always-included Kiro steering that is too big: one file over 40,000 characters, or all of them together over 100,000. Kiro IDE, Kiro for VS Code and a Kiro CLI V3 session warn at the same limits ([Kiro steering docs](https://kiro.dev/docs/steering/), updated 21 Dec 2026). AsItIs counts the files in `.kiro/steering/` at the project root with `inclusion: always` or no `inclusion`, which is the default. `fileMatch`, `manual` and `auto` files don't count, and neither does `AGENTS.md`, since the docs say only steering files you write count and don't say whether `AGENTS.md` is one.

## Bad
```markdown
# Architecture

(45,000 characters of design notes, with no frontmatter, so always included)
```

## Good
```markdown
---
inclusion: auto
name: architecture
description: Design notes for the billing and sync services. Use when changing either.
---

# Architecture
...
```

## Fix
Shorten the file, or switch it to `inclusion: auto` with a description (or `fileMatch` with a pattern) so it loads only when it matters. If you want to keep it as is, `kiroAgent.steering.sizeWarnings` (Kiro IDE) or `kiroExtension.steering.sizeWarnings` (Kiro for VS Code) turns Kiro's own warning off.
