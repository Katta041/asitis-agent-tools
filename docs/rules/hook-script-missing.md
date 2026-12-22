# hook-script-missing

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning, varies (see below) | several files or the folder layout | no | yes |

Severity: an error with onFailure "block".

## What it catches

A hook command runs a script that is not in the repo or plugin.

A command hook that runs a script by path, and the script is not there: `"$CLAUDE_PROJECT_DIR"/.claude/hooks/x.sh`, `./scripts/x.sh`, `python3 .claude/hooks/x.py`, or `${CLAUDE_PLUGIN_ROOT}/scripts/x.sh` in a plugin's `hooks/hooks.json`. Commands that test for the script first (`[ -x ... ] &&`), that `cd` first, that run from the home folder or an absolute path, and scripts under `dist/` or `build/` (built before use) are skipped. Needs `--include config`.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026): the hook did nothing and nothing was printed. The hooks docs call a failed hook a non-blocking error; with `"onFailure": "block"` it blocks the action instead, so that case is an error.

## Why it matters

A missing script is a non-blocking error, so the hook does nothing and nothing says so (tested on 2.1.355). With onFailure: "block" it blocks every matching action instead. Needs --include config.

## Bad example

```json
{ "hooks": { "PostToolUse": [{ "matcher": "Edit|Write", "hooks": [{ "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/format.sh" }] }] } }
```
`.claude/hooks/format.sh` was never committed, so nothing is formatted.

## Good example

```json
{ "hooks": { "PostToolUse": [{ "matcher": "Edit|Write", "hooks": [{ "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/format.sh" }] }] } }
```
with `.claude/hooks/format.sh` committed, mode 100755.

## How to fix

Commit the script, fix the path, or delete the hook.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line hook-script-missing -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file hook-script-missing -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "hook-script-missing": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Hooks](https://code.claude.com/docs/en/hooks), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/hook-script-missing.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
