## Catches
A hook or stdio MCP server in a Claude Code plugin that runs a file the plugin ships by a relative path, or by `${CLAUDE_PLUGIN_ROOT}/../`. Hooks and servers start in the user's project folder, and only the plugin's own folder is copied on install. Skipped when the server sets `cwd`, when an argument changes the folder (`--directory`, `--cwd`), when the hook runs `cd` first, and when the file isn't in the plugin (it may be meant for the user's project). Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026 with `claude -p`: `node ./server.js` failed with "Cannot find module" and the hook with "No such file or directory". `claude plugin validate --strict` passed both.

## Bad
```json
{ "mcpServers": { "db": { "command": "node", "args": ["./server.js"] } } }
```

## Good
```json
{ "mcpServers": { "db": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/server.js"] } } }
```

## Fix
Put `${CLAUDE_PLUGIN_ROOT}/` in front, and keep the file inside the plugin's folder.
