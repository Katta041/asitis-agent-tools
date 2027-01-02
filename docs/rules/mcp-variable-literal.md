# mcp-variable-literal

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning, varies (see below) | one file | no | yes |

Severity: a note for ${input:id} in a .mcp.json that declares "inputs" or sits next to a Visual Studio solution or project file.

## What it catches

An MCP config uses a variable form this tool passes on as plain text.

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

## Why it matters

Claude Code expands ${VAR}, VS Code ${env:VAR} and ${input:id}, Gemini CLI $VAR and ${VAR}. The wrong form isn't an error: the server gets the text "${input:token}" as its token and fails to sign in.

## Bad example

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

## Good example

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

## How to fix

Use the form from the table and set the variable in the shell that starts the tool.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line mcp-variable-literal -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file mcp-variable-literal -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "mcp-variable-literal": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/mcp), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/mcp-variable-literal.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
