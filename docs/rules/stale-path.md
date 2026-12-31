# stale-path

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning, varies (see below) | one file | no | yes |

Severity: a note when every mention of the path has a reason: the file says to write it, it's an example or a published config, or a skill may mean another project; a warning for the rest.

## What it catches

A path in backticks names a file or folder that is not in the repository.

A repo path in backticks, such as `` `src/api/routes.ts` `` or `` `packages/web/` ``, that does not exist. Only CLAUDE.md, AGENTS.md, GEMINI.md, rules, Copilot instructions (scoped ones only under `.github/`) and the project's own skills, commands and agents (under `.claude/`, `.github/`, `.agents/` and similar) are checked. A path counts only when it has two or more parts, ends in a file extension or a slash, and its first folder exists next to the file or at the repository root, in the same letter case. The path is looked up from the file's folder and from the root, and anywhere else in the repository with the same ending, since a nested file often writes paths relative to its package.

On by default. Besides the steering file it reads only files named `.gitignore` (for their patterns), checks whether paths exist and lists folders, and skips any path a `.gitignore` covers: a local config the file mentions, such as a gitignored `e2e/auth.config.ts`, is missing from every clone by design. Paths under folders such as `results/`, `output/`, `tmp/`, `logs/` and `screenshots/` are skipped, since those usually hold run output, and so are per-developer files such as `conf/custom.ini`, `settings.local.json` or `credentials.json`.

Not reported: paths in fenced code blocks, globs, URLs, placeholders (`<name>`, `{id}`, `$DIR`, `...`, `path/to/x`, `your-app/`, `YYYY-MM-DD-topic.md`, `thread-N.md`, `ChapXX/`, `ComponentName/`), home and absolute paths, `node_modules`, build output folders, dot folders other than `.github` at any depth (tool state such as `.claude/worktrees/` or `bench/.results/`), gh-aw's `.github/aw/` prompts and `.github/copilot-instructions.md` (often listed as a file tools look for), git submodules, a folder that became a module (`src/handlers/` when `src/handlers.py` exists), and link text (`broken-link` checks the target). A folder whose parent exists but holds three entries or fewer (`board/drafts/` next to `board/tasks/` and `board/config.yml`) is skipped too, because git keeps no empty folders and a tool creates them when it needs them. Text between generator markers such as `<!-- TOOL GUIDELINES START -->` and `<!-- TOOL GUIDELINES END -->` is skipped, since another tool wrote it and keeps it up to date. Lines that talk about creating, moving or removing files, give an example ("e.g.", "i.e."), or say a path may not be there ("If `a/b.ts` exists", "is gone", "there is no `a/b/`", also in Chinese, Japanese and Korean), every item of a list under a line about output ("Read all 4 output files:"), lines after a "For example:" lead-in, sections headed Example or Template (and their subsections, also in Chinese), sections that say their files come from elsewhere ("load these files from `owner/repo`", "not available locally", a package's docs under `node_modules/`), and paragraphs that name another repository (`` `acme/sdk` ``, a github.com link, "the charts repo") are skipped too, because their paths are often somewhere else.

A path the line says it isn't ("標準の `app/Models/` ではない", "不是 `src/old/`") is skipped for that mention only.

It's a note, not a warning, when the line says where new files should go and names a folder ("Browser tests should live in `tests/Browser/`", "Place tests under `src/__tests__/`"). The folder may be made with the first file, or it may have moved. "Tests live in `tests/e2e/`" says the folder is there, so that stays a warning.

It's also a note when the text gives another reason, because the path can still be out of date:

- the file says to write it ("append to `data/bot/working.md`") or to write a file in that folder ("Write to `docs/plans/PLAN-{slug}.md`")
- it's in a table column headed Example, or in a row that explains a `{{TOKEN}}`
- it's a config file and the line says "Published to `config/x.php`"
- in a skill, command or agent file only: a `config/x.php` in a Laravel app, a path alone on the line above a code block, or any path when the file has `cd <registry repo>` or similar

Each mention needs a reason of its own, wherever it is in the file. If one line just names the path as a real file, or talks about existing files there, it's a warning. The finding stays on the first mention either way, so a baseline still matches. A file that sits there under a longer name (`0.notes.md` for `notes.md`) was probably renamed, so saying to write to the old name doesn't soften it.

## Why it matters

Agents follow the paths a steering file gives them. After a rename the agent looks in the old place, finds nothing and guesses, and the instruction quietly stops working.

## Bad example

```markdown
## Layout

- API routes live in `src/server/routes/`.
- Shared types: `src/types/api.ts`.
```
The routes moved to `src/api/` and `src/types/api.ts` was split up two months ago. An agent asked to add an endpoint opens the old folder, finds nothing, and either guesses where routes go or creates `src/server/routes/` again.

## Good example

```markdown
## Layout

- API routes live in `src/api/`.
- Shared types: `src/types/` (one file per resource).
```
Both paths exist. A path you mean as an example can go in a fenced block or under an "Example" heading.

## How to fix

Update the path to where the file or folder is now, or remove the line if it no longer applies. If the path is created at run time, say so on the same line ("created by `make setup`"), or add it to `.gitignore`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line stale-path -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file stale-path -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "stale-path": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: How Claude remembers your project](https://code.claude.com/docs/en/memory), read on 16 November 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/stale-path.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
