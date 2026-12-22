## Catches
A top-level key in `.claude/settings.json` (any depth, and `.claude/settings.local.json` with `--include config-local`) that does nothing there:

- `mcpServers`: MCP servers go in `.mcp.json`; Claude Code starts nothing from settings.json. A warning.
- A key in the wrong case, such as `enableAllProjectMCPServers`. A warning.
- `includeCoAuthoredBy`: deprecated; `attribution` replaced it. A note, or a warning when `attribution.commit` or `attribution.pr` is also set, because then it is ignored.
- A key the settings reference scopes to user, managed or global config (`autoConnectIde`, `allowManagedHooksOnly`, `autoMode`) in a project file. A note.
- Any other key that is not a setting (`buildCommand`, `customInstructions`, `projectInfo`). A note, since new keys arrive every few weeks; the list is from the settings reference and the SchemaStore schema read on 23 December 2026 (Claude Code 2.1.355).

Tested with `claude -p` on 2.1.355: `buildCommand`, `customInstructions`, `includeCoAuthoredBy` and `mcpServers` produced no warning at all, and the server in `mcpServers` did not start. Needs `--include config`.

## Bad
```json
{
  "mcpServers": { "db": { "command": "npx", "args": ["-y", "db-mcp@1.2.0"] } },
  "buildCommand": "npm run build"
}
```

## Good
`.mcp.json`:
```json
{ "mcpServers": { "db": { "command": "npx", "args": ["-y", "db-mcp@1.2.0"] } } }
```
and the build command in CLAUDE.md, where Claude reads it.

## Fix
Move or delete the key. The [settings reference](https://code.claude.com/docs/en/settings-reference) lists every key with the files it can go in.
