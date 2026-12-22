## Catches
A `.claude/REVIEW.md` in a repo with no `REVIEW.md` at the root. Code Review's whole-repo file is `REVIEW.md` at the repository root. A `REVIEW.md` anywhere else is a subfolder file, and `.claude/` is just another subfolder: it adds checks only for changes under `.claude/`, and only when the default branch is protected ([Code Review docs](https://code.claude.com/docs/en/code-review-customize#use-review-md-for-review-only-rules), read 23 Dec 2026).

## Bad
```text
.claude/REVIEW.md   # severity rules for the whole repo
```

## Good
```text
REVIEW.md           # the same file, at the root
```

## Fix
Move the file to the repository root. Keep a `.claude/REVIEW.md` only for checks about changes to `.claude/` itself.
