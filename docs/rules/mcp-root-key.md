# mcp-root-key

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning, varies (see below) | one file | no | yes |

Severity: a note for a .mcp.json in the Visual Studio form ("servers" with "inputs", or next to a solution or project file).

## What it catches

MCP servers are under a top-level key this tool does not read.

MCP servers under a key the tool doesn't read. `.vscode/mcp.json` needs `servers`; `.mcp.json`, `.cursor/mcp.json`, `.github/mcp.json` and `.copilot/mcp-config.json` need `mcpServers`. Also a server written at the top level of `.mcp.json` or `.cursor/mcp.json` with no `mcpServers` around it. Needs `--include config`.

I tested the wrong key on 23 December 2026. Claude Code 2.1.357 and Cursor's CLI (2026.12.15) loaded nothing and said nothing. Copilot CLI 1.0.129 skipped the file as malformed. I didn't run VS Code: its [MCP reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) and its source both use `servers` only for this file.

[Visual Studio](https://learn.microsoft.com/en-us/visualstudio/ide/mcp-servers) reads `.mcp.json` with `servers`, often with an `inputs` list next to it, so that shape is a note, and only when the folder also has a CLAUDE.md or `.claude/`. A repo that is itself a plugin isn't checked, because a plugin's `.mcp.json` may list servers without the wrapper.

## Why it matters

VS Code reads "servers" in .vscode/mcp.json; Claude Code, Cursor and Copilot CLI read "mcpServers". With the wrong key Claude Code 2.1.357 and Cursor's CLI loaded no server and gave no error.

## Bad example

`.vscode/mcp.json`:
```json
{
  "mcpServers": {
    "docs": { "type": "http", "url": "https://mcp.example.com/mcp" }
  }
}
```

## Good example

```json
{
  "servers": {
    "docs": { "type": "http", "url": "https://mcp.example.com/mcp" }
  }
}
```

## How to fix

Rename the key. If you want one file for Claude Code and Copilot, put it in `.mcp.json` at the root with `mcpServers`. A `.mcp.json` written for Visual Studio can hold both keys: Claude Code and Copilot CLI loaded the `mcpServers` half when I tried it.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line mcp-root-key -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file mcp-root-key -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "mcp-root-key": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.visualstudio.com](https://code.visualstudio.com/docs/agents/reference/mcp-configuration), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/mcp-root-key.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
