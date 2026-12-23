## Catches
MCP servers under a key the tool doesn't read. `.vscode/mcp.json` needs `servers`; `.mcp.json`, `.cursor/mcp.json`, `.github/mcp.json` and `.copilot/mcp-config.json` need `mcpServers`. Also a server written at the top level of `.mcp.json` or `.cursor/mcp.json` with no `mcpServers` around it. Needs `--include config`.

I tested the wrong key on 23 December 2026. Claude Code 2.1.357 and Cursor's CLI (2026.12.15) loaded nothing and said nothing. Copilot CLI 1.0.129 skipped the file as malformed. I didn't run VS Code: its [MCP reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) and its source both use `servers` only for this file.

[Visual Studio](https://learn.microsoft.com/en-us/visualstudio/ide/mcp-servers) reads `.mcp.json` with `servers`, often with an `inputs` list next to it, so that shape is a note, and only when the folder also has a CLAUDE.md or `.claude/`. A repo that is itself a plugin isn't checked, because a plugin's `.mcp.json` may list servers without the wrapper.

## Bad
`.vscode/mcp.json`:
```json
{
  "mcpServers": {
    "docs": { "type": "http", "url": "https://mcp.example.com/mcp" }
  }
}
```

## Good
```json
{
  "servers": {
    "docs": { "type": "http", "url": "https://mcp.example.com/mcp" }
  }
}
```

## Fix
Rename the key. If you want one file for Claude Code and Copilot, put it in `.mcp.json` at the root with `mcpServers`. A `.mcp.json` written for Visual Studio can hold both keys: Claude Code and Copilot CLI loaded the `mcpServers` half when I tried it.
