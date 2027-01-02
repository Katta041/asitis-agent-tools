## Catches
A server entry the tool skips or can't start, in `.mcp.json`, `.cursor/mcp.json`, `.github/mcp.json`, `.copilot/mcp-config.json` and `.gemini/settings.json`:

- a `url` with no `type` in `.mcp.json` (Claude Code reads it as a local server and skips it; Cursor, Copilot CLI and Gemini CLI don't mind)
- a `type` the tool doesn't know, such as `remote` or `streamableHttp`; Cursor's CLI also refuses `streamable-http`
- no `command` and no `url`, or the address under another name such as `serverUrl`
- a `type` that doesn't match, such as `http` on an entry with only a `command`
- a `command` that is a list, `args` that is a string, or a number or boolean in `env` or `headers`
- `"command": "npx -y some-server"`, which looks for a program with that whole name

Needs `--include config`. Each case was tested on 23 December 2026 with Claude Code 2.1.357, Copilot CLI 1.0.129, Gemini CLI 0.74.1 and Cursor's CLI 2026.12.15. In Cursor's CLI one bad entry stopped the good servers in the same file too. Claude Code lists what it skipped in `claude mcp list`; a normal session doesn't show it. The rule about `type` is in the [Claude Code MCP docs](https://code.claude.com/docs/en/mcp).

An empty `url` isn't reported, since plugins use it as a placeholder.

## Bad
`.mcp.json`:
```json
{
  "mcpServers": {
    "docs": { "url": "https://mcp.example.com/mcp" }
  }
}
```

## Good
```json
{
  "mcpServers": {
    "docs": { "type": "http", "url": "https://mcp.example.com/mcp" }
  }
}
```

## Fix
Do what the message says, then run `claude mcp list` (or `copilot mcp list`, `gemini mcp list`) in the project to see that the server is there.
