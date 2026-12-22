# claude-settings-key-ignored

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | note, varies (see below) | several files or the folder layout | no | yes |

Severity: a warning for mcpServers, a key in the wrong case and includeCoAuthoredBy next to attribution; a note otherwise.

## What it catches

A settings.json key Claude Code does not read here: unknown, misplaced, deprecated or wrong scope.

A top-level key in `.claude/settings.json` (any depth, and `.claude/settings.local.json` with `--include config-local`) that does nothing there:

- `mcpServers`: MCP servers go in `.mcp.json`; Claude Code starts nothing from settings.json. A warning.
- A key in the wrong case, such as `enableAllProjectMCPServers`. A warning.
- `includeCoAuthoredBy`: deprecated; `attribution` replaced it. A note, or a warning when `attribution.commit` or `attribution.pr` is also set, because then it is ignored.
- A key the settings reference scopes to user, managed or global config (`autoConnectIde`, `allowManagedHooksOnly`, `autoMode`) in a project file. A note.
- Any other key that is not a setting (`buildCommand`, `customInstructions`, `projectInfo`). A note, since new keys arrive every few weeks; the list is from the settings reference and the SchemaStore schema read on 23 December 2026 (Claude Code 2.1.355).

Tested with `claude -p` on 2.1.355: `buildCommand`, `customInstructions`, `includeCoAuthoredBy` and `mcpServers` produced no warning at all, and the server in `mcpServers` did not start. Needs `--include config`.

## Why it matters

Claude Code skips unknown keys without any warning (tested on 2.1.355 with buildCommand and customInstructions). mcpServers in settings.json starts no server; MCP servers belong in .mcp.json. includeCoAuthoredBy is deprecated in favour of attribution. Keys the settings reference scopes to user or managed settings do nothing in a project file.

## Bad example

```json
{
  "mcpServers": { "db": { "command": "npx", "args": ["-y", "db-mcp@1.2.0"] } },
  "buildCommand": "npm run build"
}
```

## Good example

`.mcp.json`:
```json
{ "mcpServers": { "db": { "command": "npx", "args": ["-y", "db-mcp@1.2.0"] } } }
```
and the build command in CLAUDE.md, where Claude reads it.

## How to fix

Move or delete the key. The [settings reference](https://code.claude.com/docs/en/settings-reference) lists every key with the files it can go in.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line claude-settings-key-ignored -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file claude-settings-key-ignored -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "claude-settings-key-ignored": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Settings reference](https://code.claude.com/docs/en/settings-reference), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/claude-settings-key-ignored.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
