# path-rule-matches-nothing

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| drift | warning, varies (see below) | several files or the folder layout | no | yes |

Severity: warning; a note for a Kiro fileMatchPattern, because the Kiro docs do not say what the pattern is relative to, for a Cursor or Copilot pattern without a slash that only fits files below the root, for folders git ignores or a submodule that is not checked out, and for a Cursor rule read by path.

## What it catches

A rule's paths, globs, applyTo or fileMatchPattern match no file in the project.

A Claude Code rule with `paths`, a Cursor rule with `globs` or a Copilot instructions file with `applyTo` whose patterns match no file in the project. These files load only for matching files, so this one doesn't load now. It usually happens after a folder is renamed. Only runs when the whole folder is linted, and only for patterns that name a folder. It stays quiet when the folder walk was cut short, when a pattern points into a folder AsItIs does not walk (such as `node_modules` or `dist`), and for extension-only patterns like `**/*.py`: a language pack with nothing to match is harmless. On a sparse checkout, files that are not checked out count as missing. It is a note when git ignores every folder the patterns name, since those files may exist on your machine, when the patterns point into a git submodule that isn't checked out, and when a Cursor rule's `globs` only name the rule file itself and another loaded rule tells the agent to read it.

It's also a note for a Cursor or Copilot pattern without a slash, such as `*.py`, when every file it fits is below the root. Both vendors' docs (read 30 December 2026) say such a pattern is for the root folder only. I haven't run Cursor to check. I did run Copilot CLI 1.0.129 (31 December 2026), and it applies `*.py` to a file at any depth. VS Code and the cloud agent weren't run, so for Copilot the note says both and still suggests `**/*.py`, which every one of them reads the same way.

Kiro steering files with `inclusion: fileMatch` are checked the same way through `fileMatchPattern`. The [Kiro steering docs](https://kiro.dev/docs/steering/) do not say what the pattern is relative to, so it is tried from the folder that holds `.kiro` and from the project root, and reported only when neither matches. For Kiro it is a note, not a warning, until the anchoring is confirmed against the tool. A pattern wrapped in braces, such as `{src/**/*.{ts,tsx}}`, is read without the outer braces.

Claude Code reads `paths` like the lines of a `.gitignore`, counted from the folder that holds `.claude`. 208 patterns were run through 2.1.357 on 28 December 2026, and the matcher follows what it did:

- `src/**`, `src/` and `src` match a `src` folder at any depth, so `packages/web/src/a.ts` counts. `/src/**` is the one at the top only, and so is anything with a slash in the middle, like `src/api/**`.
- `./src/**`, `../src/**` and `src//a.ts` match nothing. A pattern like that is reported even when the rule's other patterns work, and in a skill's `paths` too. For `./src/**` write `/src/**`.
- `[id]` is a set of characters. For a folder really called `[id]`, write `\[id\]`.
- Upper and lower case count as the same.

A pattern those runs don't settle, such as one with an unclosed bracket, gets no finding. Cursor, Copilot and Kiro patterns are matched by their own rules.

## Why it matters

Claude Code rules with paths, Cursor rules with globs, Copilot instructions with applyTo and Kiro steering files with inclusion: fileMatch load only for matching files. When no file matches, usually after a folder was renamed, the rule doesn't load. Claude Code reads paths like .gitignore lines, so src/** matches at any depth and ./src/** matches nothing. Silent when the folder walk was cut short or a pattern points into a folder AsItIs does not walk.

## Bad example

```markdown
---
paths:
  - "src/legacy-api/**/*.ts"
---
# API rules
```
The API moved to `src/api/` last year. Nothing matches `src/legacy-api/`, so Claude never sees these rules.

## Good example

```markdown
---
paths:
  - "src/api/**/*.ts"
---
# API rules
```

## How to fix

Point the pattern at the files it is meant for. In Claude Code a pattern with no slash, like `*.sql`, matches that file name in any folder. For Cursor and Copilot write `**/*.sql` to get that, since their docs say `*.sql` is for the root folder only (Copilot CLI matches it at any depth anyway, but nobody has checked VS Code). One with a slash in the middle is relative to the folder that holds `.claude` (Claude Code), `.cursor` (Cursor) or the workspace root (Copilot).

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line path-rule-matches-nothing -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file path-rule-matches-nothing -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "path-rule-matches-nothing": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: How Claude remembers your project](https://code.claude.com/docs/en/memory), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/path-rule-matches-nothing.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
