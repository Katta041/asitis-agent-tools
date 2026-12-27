## Catches
A Claude Code rule with `paths`, a Cursor rule with `globs` or a Copilot instructions file with `applyTo` whose patterns match no file in the project. These files load only for matching files, so this one never loads. It usually happens after a folder is renamed. Only runs when the whole folder is linted, and only for patterns that name a folder. It stays quiet when the folder walk was cut short, when a pattern points into a folder AsItIs does not walk (such as `node_modules` or `dist`), and for extension-only patterns like `**/*.py`: a language pack with nothing to match is harmless. On a sparse checkout, files that are not checked out count as missing. It is a note when git ignores every folder the patterns name, since those files may exist on your machine, when they all point into a git submodule that isn't checked out, and when a Cursor rule's `globs` only name the rule file itself and another loaded rule tells the agent to read it.

When eight or more rules match nothing and that's most of the path rules in the project, they're one finding with a count: that is usually a set of rules kept to copy into other projects. `--format json` and SARIF list every file.

Kiro steering files with `inclusion: fileMatch` are checked the same way through `fileMatchPattern`. The [Kiro steering docs](https://kiro.dev/docs/steering/) do not say what the pattern is relative to, so it is tried from the folder that holds `.kiro` and from the project root, and reported only when neither matches. For Kiro it is a note, not a warning, until the anchoring is confirmed against the tool. A pattern wrapped in braces, such as `{src/**/*.{ts,tsx}}`, is read without the outer braces.

## Bad
```markdown
---
paths:
  - "src/legacy-api/**/*.ts"
---
# API rules
```
The API moved to `src/api/` last year. Nothing matches `src/legacy-api/`, so Claude never sees these rules.

## Good
```markdown
---
paths:
  - "src/api/**/*.ts"
---
# API rules
```

## Fix
Point the pattern at the files it is meant for, or delete the rule if the code is gone. A pattern with no slash, like `*.sql`, matches that file name in any folder; one with a slash is relative to the folder that holds `.claude` (Claude Code), `.cursor` (Cursor) or the workspace root (Copilot).
