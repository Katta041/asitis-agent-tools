# review-md-skipped-dir

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | several files or the folder layout | no | yes |

## What it catches

A REVIEW.md in a test, example, vendor or generated folder, which Code Review never reads.

A `REVIEW.md` in or below a folder Code Review skips: `test`, `tests`, `__tests__`, `testdata`, `fixtures`, `__fixtures__`, `golden`, `corpus`, `snapshots`, `__snapshots__`, `example`, `examples`, `sample`, `samples`, `demo`, `demos`, `generated`, `vendor`, `third_party`, `third-party`, `thirdparty`, `node_modules`, `bower_components`, `external`, `extern`, `deps`, `godeps`, `pods`, `carthage`, `site-packages` and `contrib`. Names match whole folder names at any depth, ignoring case, so `Tests` matches and `integration-tests` doesn't ([Code Review docs](https://code.claude.com/docs/en/code-review-customize#when-a-subdirectory-review-md-doesnt-apply), read 23 Dec 2026).

It is only reported when the repo has another `REVIEW.md` that Code Review does read. A `REVIEW.md` in a test fixture of a repo that doesn't use Code Review is test data, so it stays quiet. So is a repo whose `REVIEW.md` files carry frontmatter: Code Review's format has none, so frontmatter means another reviewer reads them, with its own rules about folders.

## Why it matters

Code Review skips a REVIEW.md in or below a folder named test, tests, fixtures, examples, generated, vendor, third_party, deps and the other names its docs list, at any depth, ignoring case. Reported only when the repo has a REVIEW.md that Code Review does read and none of its REVIEW.md files has frontmatter (a sign another reviewer reads them), so a fixture in a repo that doesn't use Code Review stays quiet.

## Bad example

```text
REVIEW.md
max/tests/integration/REVIEW.md   # never read
```

## Good example

```text
REVIEW.md          # has a "Changes under max/tests/" section
max/REVIEW.md
```

## How to fix

Move the checks into the root `REVIEW.md`, or into a `REVIEW.md` in a parent folder that Code Review reads.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line review-md-skipped-dir -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file review-md-skipped-dir -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "review-md-skipped-dir": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/code-review-customize), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/review-md-skipped-dir.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
