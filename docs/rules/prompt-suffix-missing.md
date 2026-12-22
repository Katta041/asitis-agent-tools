# prompt-suffix-missing

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | note | several files or the folder layout | no | yes |

## What it catches

A file in .github/prompts without the .prompt.md suffix, which VS Code doesn't list as a prompt.

A markdown file in `.github/prompts/` whose name doesn't end with `.prompt.md`, but whose frontmatter is written for a VS Code prompt (`agent`, `mode`, `tools` or `argument-hint`). VS Code lists prompt files from that folder by the suffix ("Prompt files are Markdown files with the `.prompt.md` extension", [VS Code prompt files](https://code.visualstudio.com/docs/agent-customization/prompt-files)), so it never offers this one.

A file without that frontmatter isn't reported. Plenty of repos keep prompts for GitHub Actions in `.github/prompts/` on purpose: in the 23 Dec scan of the top 1,000 repos, all 31 such files I read were workflow prompts (cockroach, onyx, iDroid, mattermost and others).

## Why it matters

VS Code reads prompt files from .github/prompts only when they end with .prompt.md. Reported only when the file has VS Code prompt frontmatter (agent, mode, tools or argument-hint): many repos keep prompts for GitHub Actions in that folder on purpose.

## Bad example

```markdown
---
agent: agent
description: Draft release notes
---
```
Saved as `.github/prompts/release-notes.md`.

## Good example

```text
.github/prompts/release-notes.prompt.md
```
The same file, with the suffix VS Code looks for.

## How to fix

`git mv .github/prompts/release-notes.md .github/prompts/release-notes.prompt.md`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line prompt-suffix-missing -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file prompt-suffix-missing -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "prompt-suffix-missing": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[VS Code docs: Prompt files](https://code.visualstudio.com/docs/agent-customization/prompt-files), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/prompt-suffix-missing.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
