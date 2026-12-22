## Catches
A markdown file in `.github/prompts/` whose name doesn't end with `.prompt.md`, but whose frontmatter is written for a VS Code prompt (`agent`, `mode`, `tools` or `argument-hint`). VS Code lists prompt files from that folder by the suffix ("Prompt files are Markdown files with the `.prompt.md` extension", [VS Code prompt files](https://code.visualstudio.com/docs/agent-customization/prompt-files)), so it never offers this one.

A file without that frontmatter isn't reported. Plenty of repos keep prompts for GitHub Actions in `.github/prompts/` on purpose: in the 23 Dec scan of the top 1,000 repos, all 31 such files I read were workflow prompts (cockroach, onyx, iDroid, mattermost and others).

## Bad
```markdown
---
agent: agent
description: Draft release notes
---
```
Saved as `.github/prompts/release-notes.md`.

## Good
```text
.github/prompts/release-notes.prompt.md
```
The same file, with the suffix VS Code looks for.

## Fix
`git mv .github/prompts/release-notes.md .github/prompts/release-notes.prompt.md`.
