## Catches
A markdown file in `.github/instructions/` (or a subfolder) whose name doesn't end with `.instructions.md`. GitHub's docs say "The file name must end with `.instructions.md`" ([repository custom instructions](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/add-custom-instructions/add-repository-instructions)), and VS Code decides a file is an instructions file by that suffix. A `README.md` or `index.md` there isn't reported, and neither is a page that a loaded file links to, directly or through such an index: Babylon.js keeps workflow pages next to its `.instructions.md` files and links them from `copilot-instructions.md`, so the agent opens them when it needs them.

## Bad
```text
.github/instructions/pr-labels.md
```

## Good
```text
.github/instructions/pr-labels.instructions.md
```
With an `applyTo` glob in its frontmatter.

## Fix
`git mv .github/instructions/pr-labels.md .github/instructions/pr-labels.instructions.md`, then add `applyTo` so Copilot knows which files it covers.
