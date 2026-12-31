# broken-import

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | one file | no | yes |

## What it catches

An @import or a Kiro #[[file:]] reference names a file that does not exist.

An `@path` import in a CLAUDE.md, a `.claude/rules/` file, a GEMINI.md, or an AGENTS.md that Claude Code reads directly, where the file does not exist. The import is silent: Claude Code and Gemini CLI load what they can find and say nothing about the rest. A token that looks like an npm package (`@scope/name`, one slash, no extension) is a note with a hint, because it is far more often a package name than a file, and in a heading (`# @scope/name`) it is not reported at all. An `@name` inside double quotes (`"Thanks @user"`) is a mention, not an import.

Also reported:

- An import whose file exists but which still loads nothing, because of what touches the path. `(@guide.md)` is one: the `@` has to start a line or follow a space, in Claude Code and in Gemini CLI. Bold (`**@guide.md**`) and a `#section` anchor are fine in Claude Code. Gemini CLI loads neither (0.74.1).
- In a GEMINI.md, punctuation on the end of the path. Gemini CLI takes the whole word after `@`, so `See @guide.md: for details` asks for a file named `guide.md:`, and `@guide.md.` or `(see @guide.md)` fails the same way (0.74.1). Claude Code did this too until 2.1.339. In 2.1.328, 2.1.331 and 2.1.334 those lines load nothing; from 2.1.341 on they load the file, so there's no finding for them in a CLAUDE.md. If your team is on an older Claude Code (`claude --version` tells you), put the import on its own line with nothing after it. Earlier versions of this page said Claude Code always fails here.
- An import of a `.mdc`, `.mdx` or `.markdown` file. Claude Code goes by the name in the import and doesn't load those (2.1.357, 30 Dec 2026). A link to the file with a name ending in `.md` does load. When the import sits in a file that CLAUDE.md imports, the finding is on the CLAUDE.md line and names that file. A picture or another kind of file Claude Code doesn't load gets no finding, but `asitis loads` leaves it out of the total.
- An import Claude Code leaves as plain text because it sits in an HTML block: the line above it holds only a tag such as `<role>` or `</role>` (or a block tag such as `<div>`), with no blank line in between. CommonMark runs such a block to the next blank line, and Claude Code does not expand an `@path` inside it ([anthropics/claude-code#110857](https://github.com/anthropics/claude-code/issues/110857), checked with Claude Code 2.1.328 and 2.1.357). `asitis loads` leaves those files out too, and an import on a line indented like code. Gemini CLI is not affected.
- In a GEMINI.md, an import of an existing file that Gemini CLI 0.74.1 doesn't read: the path starts with a digit, `_` or `~` (write `@./01-setup.md`), has a space in it, or sits between two stray backticks, which make everything between them code even many lines apart. It does read an `@path` in an HTML comment, frontmatter, a `~~~` fence or an unclosed fence, so one of those that names no file isn't reported.
- A broken import inside an imported file, reported on the import that starts the chain (`"@docs/a.md -> @b.md -> @missing.md"`). Claude Code follows imports 4 hops deep and Gemini CLI 5, so a file further down is reported as not loaded unless a shorter chain reaches it.
- A Kiro file reference in a steering file under `.kiro/steering/`: `#[[file:docs/api.md]]`, `#[[file:docs/api.md:12-28]]` or `#[[folder:config]]` where the file or folder does not exist. Kiro resolves these from the workspace root (the folder that holds `.kiro`) and leaves an unresolved-reference marker in place of one it cannot find ([Kiro steering docs](https://kiro.dev/docs/steering/)). References in fenced code or backticks, and ones with placeholders such as `<name>`, are treated as examples.

## Why it matters

Claude Code and Gemini CLI load imported files with the instructions, and Kiro does the same for #[[file:]] references in steering files. A missing file means the instructions are incomplete.

## Bad example

```markdown
@AGENTS.md
@docs/conventions.md
@docs/missing-guide.md
```
`docs/missing-guide.md` was renamed to `docs/contributing.md` last quarter. The team believes the contributing rules are loaded in every session; they have not been since the rename.

## Good example

```markdown
@AGENTS.md
@docs/conventions.md
@docs/contributing.md

We use `@tanstack/query` for data fetching.
```
The package name is in backticks, so it is not read as an import.

## How to fix

Correct the path (relative to the file that contains the import) or remove the line. Wrap package names and handles in backticks when they start a line.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line broken-import -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file broken-import -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "broken-import": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: How Claude remembers your project](https://code.claude.com/docs/en/memory), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/broken-import.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
