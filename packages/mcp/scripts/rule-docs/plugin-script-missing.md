## Catches
A `${CLAUDE_PLUGIN_ROOT}/...` script used by a plugin's MCP server, or by hooks written in `plugin.json` or a file it names, that isn't in the plugin. Scripts from the standard `hooks/hooks.json` are reported by [hook-script-missing](hook-script-missing.md). Gitignored files and anything under `dist/`, `build/`, `bin/` or `node_modules/` are skipped. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: `claude plugin validate --strict` passed it and the server failed to start.

## Bad
```json
{ "mcpServers": { "db": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/mcp/index.js"] } } }
```
The file is in `.claude-plugin/mcp/index.js`.

## Good
```json
{ "mcpServers": { "db": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/.claude-plugin/mcp/index.js"] } } }
```

## Fix
Commit the script, or fix the path. It counts from the plugin's folder, not from `.claude-plugin/`.
