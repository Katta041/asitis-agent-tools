## Catches
The root `REVIEW.md` plus the files it includes reaching 150,000 bytes. Code Review skips the include that would reach the limit whole, not cut short ([Code Review docs](https://code.claude.com/docs/en/code-review-customize#include-other-files-in-review-md), read 23 Dec 2026). The finding is on that include's line. Also reported: a root `REVIEW.md` that is that big on its own, and a subfolder `REVIEW.md` whose chain of subfolder files above it comes to 150,000 bytes, since Code Review keeps the subfolder files for a pull request within that total.

## Bad
```markdown
# Review instructions

@review-handbook.md
```
Where `REVIEW.md` is 60 KB and `review-handbook.md` is 95 KB. The handbook is never included.

## Good
```markdown
# Review instructions

@review-checklist.md
```
With a short checklist that names the handbook sections a reviewer should open.

## Fix
Shorten the files, or split the material so only what reviews need is included.
