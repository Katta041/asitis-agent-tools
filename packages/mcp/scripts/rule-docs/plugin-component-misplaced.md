## Catches
Skills, commands, agents, output styles, `hooks/hooks.json` or `.mcp.json` inside `.claude-plugin/`. Claude Code reads only the manifest there. A file is skipped when the manifest names it, or when the same file is also in the right place. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: a plugin laid out this way passed `claude plugin validate --strict`, installed, showed as enabled and had none of the files.

## Bad
```
my-plugin/.claude-plugin/plugin.json
my-plugin/.claude-plugin/commands/deploy.md
```

## Good
```
my-plugin/.claude-plugin/plugin.json
my-plugin/commands/deploy.md
```

## Fix
Move the folders up one level, next to `.claude-plugin/`.
