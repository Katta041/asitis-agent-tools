## Catches
A variable written in a form this tool doesn't expand, so the server gets the text itself. Needs `--include config`.

| File | Works | Reported |
|---|---|---|
| `.mcp.json` (Claude Code) | `${NAME}`, `${NAME:-default}` | `${env:NAME}`, `${input:id}`, `$NAME` |
| `.cursor/mcp.json` | `${env:NAME}`, `${NAME}` | `${input:id}`, `$NAME` |
| `.vscode/mcp.json` | `${env:NAME}`, `${input:id}` | `${NAME}`, `$NAME` |
| `.gemini/settings.json` | `$NAME`, `${NAME}` | `${env:NAME}`, `${input:id}` |
| `.github/mcp.json`, `.copilot/mcp-config.json` | `${NAME}`, `$NAME` | `${env:NAME}`, `${input:id}` |

All but the VS Code row were tested on 23 December 2026 with a server that writes down what it receives. The VS Code row is from its [MCP reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) and its source. Gemini CLI turns the forms it doesn't know into an empty string in `env` and leaves them as text in `args`.

`$NAME` counts only in upper case and at the start of a word. In `sh -c "..."` the shell expands it, so that isn't reported. `${input:id}` in a `.mcp.json` that declares `inputs`, or sits next to a Visual Studio solution, is a note, because it may be there for an editor that asks for the value (not tested). The message names the place and the form, never the value.

## Bad
`.mcp.json`:
```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${input:github_token}" }
    }
  }
}
```
Claude Code sends the header `Bearer ${input:github_token}`.

## Good
```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" }
    }
  }
}
```

## Fix
Use the form from the table and set the variable in the shell that starts the tool.
