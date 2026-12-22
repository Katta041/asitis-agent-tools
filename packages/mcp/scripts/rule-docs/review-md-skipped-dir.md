## Catches
A `REVIEW.md` in or below a folder Code Review skips: `test`, `tests`, `__tests__`, `testdata`, `fixtures`, `__fixtures__`, `golden`, `corpus`, `snapshots`, `__snapshots__`, `example`, `examples`, `sample`, `samples`, `demo`, `demos`, `generated`, `vendor`, `third_party`, `third-party`, `thirdparty`, `node_modules`, `bower_components`, `external`, `extern`, `deps`, `godeps`, `pods`, `carthage`, `site-packages` and `contrib`. Names match whole folder names at any depth, ignoring case, so `Tests` matches and `integration-tests` doesn't ([Code Review docs](https://code.claude.com/docs/en/code-review-customize#when-a-subdirectory-review-md-doesnt-apply), read 23 Dec 2026).

It is only reported when the repo has another `REVIEW.md` that Code Review does read. A `REVIEW.md` in a test fixture of a repo that doesn't use Code Review is test data, so it stays quiet. So is a repo whose `REVIEW.md` files carry frontmatter: Code Review's format has none, so frontmatter means another reviewer reads them, with its own rules about folders.

## Bad
```text
REVIEW.md
max/tests/integration/REVIEW.md   # never read
```

## Good
```text
REVIEW.md          # has a "Changes under max/tests/" section
max/REVIEW.md
```

## Fix
Move the checks into the root `REVIEW.md`, or into a `REVIEW.md` in a parent folder that Code Review reads.
