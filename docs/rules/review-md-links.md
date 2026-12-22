# review-md-links

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | error | several files or the folder layout | no | yes |

## What it catches

REVIEW.md and its includes have more than 64 Markdown links, so Code Review skips it.

More than 64 relative Markdown links across the root `REVIEW.md` and the files it includes with `@` lines. Claude Code's Code Review then skips the whole root `REVIEW.md`, includes and all, and the check run says the instructions weren't applied ([Code Review docs](https://code.claude.com/docs/en/code-review-customize), read 23 Dec 2026). Links to `http`, `https` and `mailto` addresses, `#` anchors, links in an included skill, images, and links inside code fences or code spans aren't counted. A subfolder `REVIEW.md` with more than 64 is reported on its own, since the troubleshooting page says it gets skipped the same way.

The biggest root `REVIEW.md` I found in the top 1,000 repos had 34 (vercel/next.js), so this is rare, but when it happens nothing in the file applies.

## Why it matters

Code Review counts the Markdown links in the root REVIEW.md and the files it includes. Past 64 it skips the whole root REVIEW.md, not only the includes. Links to http, https and mailto addresses, # anchors and links in an included skill don't count. A subfolder REVIEW.md with more than 64 is skipped too.

## Bad example

```markdown
# Review instructions

- Route handlers follow [the API guide](docs/api.md)
- Caching rules are in [caching](docs/caching.md)
... 63 more links like these
```

## Good example

```markdown
# Review instructions

- Route handlers follow the API guide in `docs/api.md`
- Caching rules are in `docs/caching.md`
```

## How to fix

Write paths as plain text in backticks, or move reference material out of `REVIEW.md` and its includes. The reviewer can still open a path it sees in backticks.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line review-md-links -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file review-md-links -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "review-md-links": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/code-review-customize), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/review-md-links.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
