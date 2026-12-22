# review-md-size

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| budget | warning | several files or the folder layout | no | yes |

## What it catches

REVIEW.md plus its includes reach 150,000 bytes, so an include is skipped whole.

The root `REVIEW.md` plus the files it includes reaching 150,000 bytes. Code Review skips the include that would reach the limit whole, not cut short ([Code Review docs](https://code.claude.com/docs/en/code-review-customize#include-other-files-in-review-md), read 23 Dec 2026). The finding is on that include's line. Also reported: a root `REVIEW.md` that is that big on its own, and a subfolder `REVIEW.md` whose chain of subfolder files above it comes to 150,000 bytes, since Code Review keeps the subfolder files for a pull request within that total.

## Why it matters

Code Review keeps REVIEW.md and the files it includes under 150,000 bytes combined. A file that would reach the limit is skipped whole, not cut short.

## Bad example

```markdown
# Review instructions

@review-handbook.md
```
Where `REVIEW.md` is 60 KB and `review-handbook.md` is 95 KB. The handbook is never included.

## Good example

```markdown
# Review instructions

@review-checklist.md
```
With a short checklist that names the handbook sections a reviewer should open.

## How to fix

Shorten the files, or split the material so only what reviews need is included.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line review-md-size -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file review-md-size -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "review-md-size": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/code-review-customize), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/review-md-size.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
