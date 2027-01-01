# review-md-include

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | several files or the folder layout | no | yes |

## What it catches

An @ include in REVIEW.md that Code Review leaves as plain text or skips.

An `@` line in `REVIEW.md` that Code Review doesn't turn into an include ([Code Review docs](https://code.claude.com/docs/en/code-review-customize#include-other-files-in-review-md), read 23 Dec 2026):

- the name points into a folder (`@docs/review.md`); only files beside `REVIEW.md` are included, plus skills written as `.claude/skills/<folder>/SKILL.md`
- the case doesn't match the file (`@Review-API.md` for `review-api.md`), the name has a space, or no file beside `REVIEW.md` has that name. These lines stay in the text, and the check run doesn't mention them
- `@file.md` in the middle of a sentence, when the file exists and isn't also included on a line of its own
- a ninth include (eight files at most; a repeated skill line counts again)
- a skill that is missing, over 30,000 bytes, or reached through a symlink
- an `@` line inside an included file or a subfolder `REVIEW.md`: includes work one level deep, from the root file only

Tested with local `/code-review` (`claude -p`, Claude Code 2.1.355, 23 Dec 2026) on a commit ahead of `origin/main`, with a canary instruction in `REVIEW.md` and another in the included file. A good `@review-extra.md` line applied both (3 of 3 runs). With `@docs/review-extra.md` (0 of 3) or `@missing.md` (0 of 2) nothing in `REVIEW.md` applied, so locally a bad include line costs you the whole file, not just the line. The message says so for those two cases.

Lines that don't look like a file name (`@alice`, `@org/team`) and lines in code fences or HTML comments are left alone.

## Why it matters

Code Review includes a file only from a line in the root REVIEW.md that holds just @ and a file name beside REVIEW.md, spelt with the exact case and no spaces, at most eight files and one level deep. A skill include must be .claude/skills/<folder>/SKILL.md, a regular file of 30,000 bytes or less. Other @ lines stay in the text.

## Bad example

```markdown
# Review instructions

See @review-security.md for the security rules.
@docs/review-api.md
```

## Good example

```markdown
# Review instructions

@review-security.md
@review-api.md
```
With `review-security.md` and `review-api.md` at the repository root, next to `REVIEW.md`.

## How to fix

Put each include on a line of its own, with only `@` and the file name, and keep the file at the repository root with the exact same name. Merge small files if you have more than eight.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line review-md-include -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file review-md-include -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "review-md-include": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/code-review-customize), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/review-md-include.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
