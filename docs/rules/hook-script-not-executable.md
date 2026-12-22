# hook-script-not-executable

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning, varies (see below) | several files or the folder layout | no | yes |

Severity: an error with onFailure "block".

## What it catches

A hook command runs a script directly that does not have the execute bit.

A command hook that runs a script directly (as the command, not through `bash`, `python3` or `node`) when the file has no execute bit. Not checked on Windows, which has no execute bit. Needs `--include config`.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026): a 0644 script run as the command did nothing and printed nothing; the same file run as `sh script.sh` worked. anthropics/claude-code issue 94362 lost its deny guards this way.

## Why it matters

The shell refuses to run it, the hook fails open and Claude Code says nothing (tested on 2.1.355; claude-code#94362 lost its deny guards this way). Calling it through bash or python works. Not checked on Windows. Needs --include config.

## Bad example

```json
{ "hooks": { "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": ".claude/hooks/guard.sh" }] }] } }
```
with `.claude/hooks/guard.sh` committed as mode 100644.

## Good example

```bash
git update-index --chmod=+x .claude/hooks/guard.sh
chmod +x .claude/hooks/guard.sh
```
or `"command": "bash .claude/hooks/guard.sh"`.

## How to fix

Set the execute bit in git (a plain `chmod` on your machine does not reach other clones), or call the script through its interpreter.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line hook-script-not-executable -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file hook-script-not-executable -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "hook-script-not-executable": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Hooks](https://code.claude.com/docs/en/hooks), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/hook-script-not-executable.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
