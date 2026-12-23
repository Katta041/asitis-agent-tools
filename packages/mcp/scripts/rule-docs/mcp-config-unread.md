## Catches
A `.claude/mcp.json` or `.claude/.mcp.json` with a server in it. Claude Code reads project servers from [`.mcp.json` at the project root](https://code.claude.com/docs/en/mcp), next to `.claude/`, not inside it. With both files in place and no root `.mcp.json`, Claude Code 2.1.357 started no server and printed nothing (23 December 2026).

It is a note when the root has a `.mcp.json` as well. Needs `--include config`.

## Bad
```text
.claude/mcp.json
.claude/settings.json
```

## Good
```text
.claude/settings.json
.mcp.json
```

## Fix
`git mv .claude/mcp.json .mcp.json`. If a script starts Claude Code with `--mcp-config .claude/mcp.json`, the file works there; turn the rule off for the repo in `.asitisrc.json`.
