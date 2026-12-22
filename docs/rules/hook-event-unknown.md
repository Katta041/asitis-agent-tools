# hook-event-unknown

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning | several files or the folder layout | no | yes |

## What it catches

Hook event name is not a documented event.

A hook event name Claude Code does not have, in `.claude/settings.json` (any depth), a plugin's `hooks/hooks.json`, or the `hooks` of a subagent, skill or command. Names are case-sensitive, so `preToolUse` is unknown too; the message suggests the closest event. Settings files need `--include config`; frontmatter is always checked.

Claude Code 2.1.355 skips the event with "Unknown hook event ... was ignored", a warning only `claude -p` and `claude doctor` show (tested 23 December 2026).

## Why it matters

Claude Code skips hooks under an unknown event name (tested on 2.1.355), so they never run. Event names are case-sensitive.

## Bad example

```json
{ "hooks": { "PreToolUser": [{ "hooks": [{ "type": "command", "command": "./check.sh" }] }] } }
```

## Good example

```json
{ "hooks": { "PreToolUse": [{ "hooks": [{ "type": "command", "command": "./check.sh" }] }] } }
```

## How to fix

Use an event from the [hooks reference](https://code.claude.com/docs/en/hooks#hook-events).

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line hook-event-unknown -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file hook-event-unknown -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "hook-event-unknown": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Hooks](https://code.claude.com/docs/en/hooks), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/hook-event-unknown.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
