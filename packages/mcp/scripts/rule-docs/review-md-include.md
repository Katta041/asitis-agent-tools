## Catches
An `@` line in `REVIEW.md` that Code Review doesn't turn into an include ([Code Review docs](https://code.claude.com/docs/en/code-review-customize#include-other-files-in-review-md), read 23 Dec 2026):

- the name points into a folder (`@docs/review.md`); only files beside `REVIEW.md` are included, plus skills written as `.claude/skills/<folder>/SKILL.md`
- the case doesn't match the file (`@Review-API.md` for `review-api.md`), the name has a space, or no file beside `REVIEW.md` has that name. These lines stay in the text, and the check run doesn't mention them
- `@file.md` in the middle of a sentence, when the file exists and isn't also included on a line of its own
- a ninth include (eight files at most; a repeated skill line counts again)
- a skill that is missing, over 30,000 bytes, or reached through a symlink
- an `@` line inside an included file or a subfolder `REVIEW.md`: includes work one level deep, from the root file only

Tested with local `/code-review` (`claude -p`, Claude Code 2.1.355, 23 Dec 2026) on a commit ahead of `origin/main`, with a canary instruction in `REVIEW.md` and another in the included file. A good `@review-extra.md` line applied both (3 of 3 runs). With `@docs/review-extra.md` (0 of 3) or `@missing.md` (0 of 2) nothing in `REVIEW.md` applied, so locally a bad include line costs you the whole file, not just the line. The message says so for those two cases.

Lines that don't look like a file name (`@alice`, `@org/team`) and lines in code fences or HTML comments are left alone.

## Bad
```markdown
# Review instructions

See @review-security.md for the security rules.
@docs/review-api.md
```

## Good
```markdown
# Review instructions

@review-security.md
@review-api.md
```
With `review-security.md` and `review-api.md` at the repository root, next to `REVIEW.md`.

## Fix
Put each include on a line of its own, with only `@` and the file name, and keep the file at the repository root with the exact same name. Merge small files if you have more than eight.
