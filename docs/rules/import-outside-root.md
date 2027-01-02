# import-outside-root

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning, varies (see below) | one file | no | yes |

Severity: a note for a markdown file in a folder next to the project or under ~/.claude; a warning for the rest.

## What it catches

An @import or a Kiro file reference reaches outside the project.

An `@path` import that reaches outside the project: a home-folder path such as `@~/.claude/prefs.md`, or a relative path that climbs above the root.

Also a Kiro `#[[file:...]]` or `#[[folder:...]]` reference in a `.kiro/steering/` file that climbs out of the project, such as `#[[file:../shared/standards.md]]`. AsItIs does not read outside the project, so the reference is not checked, and a teammate or a cloud session may not have the file ([Kiro steering docs](https://kiro.dev/docs/steering/)).

`@/routes` or `@/` in a sentence is the TypeScript alias for a source folder, so it isn't reported. The same path on a line of its own is, and so is any path with a file extension and any system folder, such as `@/proc/self/environ` or `@/run/secrets/db`.

A markdown file you share on purpose is a note: one under `~/.claude/`, or one in a folder next to the project or a level above that (`@../shared/ORG.md`). Anything else outside the project is a warning. That includes the rest of your home folder, `@/etc/...`, folders that start with a dot, other file types, and a link inside the project that leads out of it.

For a GEMINI.md it's always a warning. Gemini CLI 0.74.1 has no approval step: it loads imports only from the Git repository the GEMINI.md is in, or from its own folder when there's no repository, and drops the rest without a word. A nested repository or a submodule counts as its own. When the repository starts above the folder asitis was given, it's a note.

## Why it matters

Claude Code asks for approval before loading external imports, and teammates will not have the file. The same goes for a Kiro #[[file:]] reference that leaves the workspace.

## Bad example

```markdown
# CLAUDE.md

@~/.claude/my-preferences.md
```
Claude Code treats an import outside the working directory as external and shows an approval dialog the first time; if the person declines, the import stays off. Teammates do not have the file at all, so the project instructions differ from one machine to the next. `claude -p` never shows the dialog, so in scripts and CI the import loads only if someone already approved it in an interactive session.

## Good example

```markdown
# CLAUDE.md

@docs/conventions.md
```
Personal preferences go in `~/.claude/CLAUDE.md`, which loads for every project without a dialog, or in `CLAUDE.local.md`, which is gitignored.

## How to fix

Move the imported content into the repository, or move the import to a user-scope file (`~/.claude/CLAUDE.md`, `~/.claude/rules/`) where external imports are trusted as your own configuration.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line import-outside-root -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file import-outside-root -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "import-outside-root": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: How Claude remembers your project](https://code.claude.com/docs/en/memory), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/import-outside-root.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
