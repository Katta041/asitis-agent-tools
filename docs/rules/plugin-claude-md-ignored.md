# plugin-claude-md-ignored

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | several files or the folder layout | no | yes |

## What it catches

CLAUDE.md at a plugin root.

A `CLAUDE.md` next to a plugin's `.claude-plugin/plugin.json`, in a subfolder of the repo. The Claude Code plugin reference says "A `CLAUDE.md` at the plugin root isn't loaded as context, and `claude plugin validate` warns when it finds one" ([manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference)). People who install the plugin never get it. It still loads for someone working in that folder of the repo, which is why it's easy to think it works.

A plugin at the repo root isn't reported: its `CLAUDE.md` is also the repo's own instructions file. In a plugin copied whole into a skills folder (`.claude/skills/<name>/`) it's a note, since the file is there for the plugin's own developers.

## Why it matters

Claude Code never loads a plugin's own CLAUDE.md for people who install the plugin. It loads only for someone working in that folder of the repo.

## Bad example

```text
plugins/review/.claude-plugin/plugin.json
plugins/review/CLAUDE.md      # "Always run the linter before reviewing"
```

## Good example

```text
plugins/review/.claude-plugin/plugin.json
plugins/review/skills/review/SKILL.md
```

## How to fix

Move instructions that users of the plugin need into a skill (`<plugin>/skills/<name>/SKILL.md`), an agent or a command. Keep the `CLAUDE.md` only if it's for people developing the plugin.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line plugin-claude-md-ignored -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file plugin-claude-md-ignored -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "plugin-claude-md-ignored": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Plugin manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/plugin-claude-md-ignored.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
