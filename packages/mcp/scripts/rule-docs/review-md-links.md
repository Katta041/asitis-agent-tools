## Catches
More than 64 relative Markdown links across the root `REVIEW.md` and the files it includes with `@` lines. Claude Code's Code Review then skips the whole root `REVIEW.md`, includes and all, and the check run says the instructions weren't applied ([Code Review docs](https://code.claude.com/docs/en/code-review-customize), read 23 Dec 2026). Links to `http`, `https` and `mailto` addresses, `#` anchors, links in an included skill, images, and links inside code fences or code spans aren't counted. A subfolder `REVIEW.md` with more than 64 is reported on its own, since the troubleshooting page says it gets skipped the same way.

The biggest root `REVIEW.md` I found in the top 1,000 repos had 34 (vercel/next.js), so this is rare, but when it happens nothing in the file applies.

## Bad
```markdown
# Review instructions

- Route handlers follow [the API guide](docs/api.md)
- Caching rules are in [caching](docs/caching.md)
... 63 more links like these
```

## Good
```markdown
# Review instructions

- Route handlers follow the API guide in `docs/api.md`
- Caching rules are in `docs/caching.md`
```

## Fix
Write paths as plain text in backticks, or move reference material out of `REVIEW.md` and its includes. The reviewer can still open a path it sees in backticks.
