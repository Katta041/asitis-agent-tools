# review-md-not-root

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | several files or the folder layout | no | yes |

## What it catches

.claude/REVIEW.md with no root REVIEW.md: it only covers changes under .claude/.

A `.claude/REVIEW.md` in a repo with no `REVIEW.md` at the root. Code Review's whole-repo file is `REVIEW.md` at the repository root. A `REVIEW.md` anywhere else is a subfolder file, and `.claude/` is just another subfolder: it adds checks only for changes under `.claude/`, and only when the default branch is protected ([Code Review docs](https://code.claude.com/docs/en/code-review-customize#use-review-md-for-review-only-rules), read 23 Dec 2026).

## Why it matters

Code Review's whole-repo file is REVIEW.md at the repository root. A REVIEW.md in .claude/ is a subfolder file: it adds checks only for changes under .claude/, and only when the default branch is protected.

## Bad example

```text
.claude/REVIEW.md   # severity rules for the whole repo
```

## Good example

```text
REVIEW.md           # the same file, at the root
```

## How to fix

Move the file to the repository root. Keep a `.claude/REVIEW.md` only for checks about changes to `.claude/` itself.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line review-md-not-root -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file review-md-not-root -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "review-md-not-root": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/code-review-customize), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/review-md-not-root.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
