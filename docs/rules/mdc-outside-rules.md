# mdc-outside-rules

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning, depends on location (see below) | several files or the folder layout | no | yes |

Severity: warning inside a .cursor folder; a note inside another agent folder (.agents, .claude, .github and so on), since a script may copy the file into .cursor/rules. Not reported anywhere else.

## What it catches

A .mdc rule file outside .cursor/rules, where Grok Build (formerly Cursor) doesn't read it.

A `.mdc` file that isn't under a `.cursor/rules/` folder. `.mdc` is Grok Build's (formerly Cursor) rule format, and "Project rules live in `.cursor/rules` as `.mdc` files" ([Grok Build rules docs](https://docs.grok.com/build/agents-window/rules)). A file like `.cursor/index.mdc` or `docs/.cursor/rules.mdc` looks like a rule, may even say `alwaysApply: true`, and is never applied.

Inside a `.cursor` folder it's a warning. Inside another agent folder (`.agents/rules/*.mdc`, say) it's a note: some repos keep the source there and copy it into `.cursor/rules` with a setup script. A `.mdc` anywhere else isn't reported: in the 23 Dec scan of the top 1,000 repos those were all content for other people (a Cursor plugin's `rules/` folder, a rules file a docs site offers for download, an integration package), not mistakes. Not reported: `.cursor/commands/` (it takes `.md` commands, and what Grok Build does with a `.mdc` there isn't documented), a folder that `.cursor/rules` symlinks to, a file whose name is already in `.cursor/rules` (a synced copy), and test, fixture, example or template folders. More than three in one folder give one finding with a count, on the first file that isn't a synced copy.

It's a note, too, when a folder between `.cursor/` and the file has both a README and a licence. That's another repository copied in whole, usually a library of rules to pick from.

## Why it matters

Grok Build reads project rules from .cursor/rules/*.mdc. A .mdc file anywhere else, say .cursor/index.mdc, is never applied, whatever its alwaysApply or globs say.

## Bad example

```text
.cursor/index.mdc
```

## Good example

```text
.cursor/rules/index.mdc
```

## How to fix

Move the file into `.cursor/rules/` (a subfolder there is fine). If a script copies it there on purpose, turn the rule off for that folder in `.asitisrc.json`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line mdc-outside-rules -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file mdc-outside-rules -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "mdc-outside-rules": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Grok Build (formerly Cursor) docs: Rules](https://docs.grok.com/build/agents-window/rules), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/mdc-outside-rules.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
