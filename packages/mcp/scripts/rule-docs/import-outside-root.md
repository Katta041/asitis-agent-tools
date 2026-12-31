## Catches
An `@path` import that reaches outside the project: a home-folder path such as `@~/.claude/prefs.md`, or a relative path that climbs above the root.

Also a Kiro `#[[file:...]]` or `#[[folder:...]]` reference in a `.kiro/steering/` file that climbs out of the project, such as `#[[file:../shared/standards.md]]`. AsItIs does not read outside the project, so the reference is not checked, and a teammate or a cloud session may not have the file ([Kiro steering docs](https://kiro.dev/docs/steering/)).

`@/routes` or `@/` in a sentence is the TypeScript alias for a source folder, so it isn't reported. The same path on a line of its own is, and so is any path with a file extension and any system folder, such as `@/proc/self/environ` or `@/run/secrets/db`.

A markdown file you share on purpose is a note: one under `~/.claude/`, or one in a folder next to the project or a level above that (`@../shared/ORG.md`). Anything else outside the project is a warning. That includes the rest of your home folder, `@/etc/...`, folders that start with a dot, other file types, and a link inside the project that leads out of it.

For a GEMINI.md it's always a warning. Gemini CLI 0.74.1 has no approval step: it loads imports only from the Git repository the GEMINI.md is in, or from its own folder when there's no repository, and drops the rest without a word. A nested repository or a submodule counts as its own. When the repository starts above the folder asitis was given, it's a note.

## Bad
```markdown
# CLAUDE.md

@~/.claude/my-preferences.md
```
Claude Code treats an import outside the working directory as external and shows an approval dialog the first time; if the person declines, the import stays off. Teammates do not have the file at all, so the project instructions differ from one machine to the next. `claude -p` never shows the dialog, so in scripts and CI the import loads only if someone already approved it in an interactive session.

## Good
```markdown
# CLAUDE.md

@docs/conventions.md
```
Personal preferences go in `~/.claude/CLAUDE.md`, which loads for every project without a dialog, or in `CLAUDE.local.md`, which is gitignored.

## Fix
Move the imported content into the repository, or move the import to a user-scope file (`~/.claude/CLAUDE.md`, `~/.claude/rules/`) where external imports are trusted as your own configuration.
