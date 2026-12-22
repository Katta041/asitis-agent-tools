## Catches
A hook event name Claude Code does not have, in `.claude/settings.json` (any depth), a plugin's `hooks/hooks.json`, or the `hooks` of a subagent, skill or command. Names are case-sensitive, so `preToolUse` is unknown too; the message suggests the closest event. Settings files need `--include config`; frontmatter is always checked.

Claude Code 2.1.355 skips the event with "Unknown hook event ... was ignored", a warning only `claude -p` and `claude doctor` show (tested 23 December 2026).

## Bad
```json
{ "hooks": { "PreToolUser": [{ "hooks": [{ "type": "command", "command": "./check.sh" }] }] } }
```

## Good
```json
{ "hooks": { "PreToolUse": [{ "hooks": [{ "type": "command", "command": "./check.sh" }] }] } }
```

## Fix
Use an event from the [hooks reference](https://code.claude.com/docs/en/hooks#hook-events).
