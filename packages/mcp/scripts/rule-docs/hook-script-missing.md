## Catches
A command hook that runs a script by path, and the script is not there: `"$CLAUDE_PROJECT_DIR"/.claude/hooks/x.sh`, `./scripts/x.sh`, `python3 .claude/hooks/x.py`, or `${CLAUDE_PLUGIN_ROOT}/scripts/x.sh` in a plugin's `hooks/hooks.json`. Commands that test for the script first (`[ -x ... ] &&`), that `cd` first, that run from the home folder or an absolute path, and scripts under `dist/` or `build/` (built before use) are skipped. Needs `--include config`.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026): the hook did nothing and nothing was printed. The hooks docs call a failed hook a non-blocking error; with `"onFailure": "block"` it blocks the action instead, so that case is an error.

## Bad
```json
{ "hooks": { "PostToolUse": [{ "matcher": "Edit|Write", "hooks": [{ "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/format.sh" }] }] } }
```
`.claude/hooks/format.sh` was never committed, so nothing is formatted.

## Good
```json
{ "hooks": { "PostToolUse": [{ "matcher": "Edit|Write", "hooks": [{ "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/format.sh" }] }] } }
```
with `.claude/hooks/format.sh` committed, mode 100755.

## Fix
Commit the script, fix the path, or delete the hook.
