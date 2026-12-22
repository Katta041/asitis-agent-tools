# instructions-suffix-missing

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | several files or the folder layout | no | yes |

## What it catches

A file in .github/instructions without the .instructions.md suffix, which Copilot skips.

A markdown file in `.github/instructions/` (or a subfolder) whose name doesn't end with `.instructions.md`. GitHub's docs say "The file name must end with `.instructions.md`" ([repository custom instructions](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/add-custom-instructions/add-repository-instructions)), and VS Code decides a file is an instructions file by that suffix. A `README.md` or `index.md` there isn't reported, and neither is a page that a loaded file links to, directly or through such an index: Babylon.js keeps workflow pages next to its `.instructions.md` files and links them from `copilot-instructions.md`, so the agent opens them when it needs them.

## Why it matters

Copilot reads path-specific instructions from .github/instructions only when the file name ends with .instructions.md. GitHub's docs say the suffix is required, and VS Code picks the files by it. A page that a loaded file links to is read on demand, so it is not reported.

## Bad example

```text
.github/instructions/pr-labels.md
```

## Good example

```text
.github/instructions/pr-labels.instructions.md
```
With an `applyTo` glob in its frontmatter.

## How to fix

`git mv .github/instructions/pr-labels.md .github/instructions/pr-labels.instructions.md`, then add `applyTo` so Copilot knows which files it covers.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line instructions-suffix-missing -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file instructions-suffix-missing -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "instructions-suffix-missing": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[GitHub docs: Repository custom instructions](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/add-custom-instructions/add-repository-instructions), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/instructions-suffix-missing.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
