## Catches
A command hook that runs a script directly (as the command, not through `bash`, `python3` or `node`) when the file has no execute bit. Not checked on Windows, which has no execute bit. Needs `--include config`.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026): a 0644 script run as the command did nothing and printed nothing; the same file run as `sh script.sh` worked. anthropics/claude-code issue 94362 lost its deny guards this way.

## Bad
```json
{ "hooks": { "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": ".claude/hooks/guard.sh" }] }] } }
```
with `.claude/hooks/guard.sh` committed as mode 100644.

## Good
```bash
git update-index --chmod=+x .claude/hooks/guard.sh
chmod +x .claude/hooks/guard.sh
```
or `"command": "bash .claude/hooks/guard.sh"`.

## Fix
Set the execute bit in git (a plain `chmod` on your machine does not reach other clones), or call the script through its interpreter.
