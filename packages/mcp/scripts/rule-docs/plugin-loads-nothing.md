## Catches
A plugin whose folder has no skills, commands, agents, hooks, servers or other parts where Claude Code looks, and whose manifest names none. A plugin that only lists `dependencies` is fine. Skipped when the folder is empty (often a submodule that isn't checked out), when its component folders are gitignored, in `examples/`, and for a `plugin.json` next to a marketplace that doesn't list it. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: such a plugin passed `claude plugin validate --strict`, installed, showed as enabled, and `claude plugin details` listed 0 of everything. The usual cause is a source that points one folder too high, or a skill that isn't under `skills/`.

## Bad
```
skills/.claude-plugin/plugin.json
skills/wren/SKILL.md
```
The plugin's folder is `skills/`, so Claude Code looks in `skills/skills/`.

## Good
```
.claude-plugin/plugin.json
skills/wren/SKILL.md
```

## Fix
Point the source at the folder that holds `skills/`, or name the parts in `plugin.json`.
