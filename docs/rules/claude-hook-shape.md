# claude-hook-shape

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | error, varies (see below) | several files or the folder layout | no | yes |

Severity: an error when the whole settings file or the subagent stops loading; a warning when one event, group or handler is skipped.

## What it catches

A hooks block Claude Code skips, or that stops the settings file or subagent loading.

A `hooks` block Claude Code cannot use: a matcher group with no `hooks` list (the old flat `{ "command": ..., "toolFilter": [...] }` shape), an event whose value is an object instead of a list, a `matcher` that is not a string, and a handler with no `type`. Checks `.claude/settings.json` at any depth and a plugin's `hooks/hooks.json`. Needs `--include config`.

It also checks `hooks` in the frontmatter of a subagent in `.claude/agents`, on every lint. There the cost is higher: with `hooks: []`, a value that isn't a mapping, or a known event with no proper list of groups, Claude Code 2.1.357 (tested 27 December 2026) doesn't load the subagent at all, and only the debug log says so. `hooks: {}`, an empty event and event names Claude Code doesn't know are harmless.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026). A group with no `hooks` list made Claude Code drop the whole settings file: "These settings did not load, so nothing in them is in effect, including hooks, permission rules and sandbox settings". The other three are skipped one entry at a time with a warning that only `claude -p` and `claude doctor` show. On 2.1.202 a non-string matcher disabled every hook in the file (anthropics/claude-code issue 75071); 2.1.355 skips only that group.

## Why it matters

A subagent in .claude/agents with hooks it cannot read (hooks: [], or an event with no list of groups) is not loaded at all (tested on 2.1.357). In settings, tested on 2.1.355: a matcher group with no "hooks" list (the old flat {command, toolFilter} shape) makes Claude Code drop the whole settings file, permission rules included. An event that is not a list, a matcher that is not a string and a handler with no type are each skipped with a warning only claude -p shows.

## Bad example

```json
{
  "hooks": {
    "PreToolUse": [
      { "command": ".claude/hooks/pre-write.sh", "toolFilter": ["Write"] }
    ]
  }
}
```
None of the hooks run, and neither do the permission rules in the same file.

## Good example

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Write", "hooks": [{ "type": "command", "command": ".claude/hooks/pre-write.sh" }] }
    ]
  }
}
```

## How to fix

Each event is a list of groups; each group has an optional string `matcher` and a `hooks` list of handlers, and each handler has a `type`. `claude -p "hi"` in the project prints what it skipped. In a subagent with no hooks, delete the `hooks` line.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line claude-hook-shape -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file claude-hook-shape -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "claude-hook-shape": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: Hooks](https://code.claude.com/docs/en/hooks), read on 27 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/claude-hook-shape.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
