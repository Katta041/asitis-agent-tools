# claude-permission-rule-dead

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | warning | several files or the folder layout | no | yes |

## What it catches

A permission rule that is skipped, never matches or covers less than it seems to.

A rule in `permissions.allow`, `ask` or `deny` that Claude Code skips, that can never match, or that covers less than it seems to:

- `mcp__server__:*`: `:*` is a suffix for Bash rules only, so after an MCP prefix it is a literal colon and matches no tool.
- An allow rule with a wildcard in the MCP server part (`mcp__*`, `mcp__git*__x`): skipped. Deny and ask rules may use it.
- Text after the closing parenthesis (`Bash(ls) x`): skipped as malformed.
- `Write(path)`, `NotebookEdit(path)`, `MultiEdit(path)`, `Glob(path)` or `Grep(path)` with a path: accepted, never matched, because Claude Code checks paths against `Edit(...)` and `Read(...)` rules. A deny rule of this kind blocks nothing.
- A `*` earlier in a Bash rule that ends in `:*` (`Bash(git push * main:*)`): the `:*` makes Claude Code compare everything before it as plain text, so it matches only a command with a real `*` in that place. An allow rule whose `*` is inside quotes (`Bash(python3 -c "print(2*3)":*)`) works as approved and is left alone.
- `Read(/etc/**)` or `Edit(/usr/local/**)` in `deny` or `ask`: in project settings one leading `/` is the project folder, so the system folder isn't covered. Flagged for `etc`, `usr`, `home`, `root`, `proc`, `Users` and `Volumes` when the project has no such folder. Not flagged in `allow`, where the rule works as soon as the project has the folder.
- `Read($CLAUDE_PROJECT_DIR/**)` or `Read($HOME/.ssh/**)`: variables aren't expanded in rules.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026): `mcp__probe__:*` left the MCP call refused, as with no rule; `mcp__probe` and `mcp__probe__*` allowed it. `Write(out.txt)` did not allow the write and printed "is not matched by file permission checks".

Tested on 2.1.357 (27 December 2026): with `Bash(git push * main:*)` in `deny`, `git push origin main` ran; with `Bash(git push * main*)` it was refused. With reads allowed and `Read(/etc/hosts)` in `deny`, the read of `/etc/hosts` went through; the `//` form was refused. (Without the allow, Claude Code asks first because the file is outside the project.) `claude -p` warns about the first one at startup. For the path rules it says nothing. Needs `--include config`.

## Why it matters

Tested on 2.1.355: mcp__server__:* in allow matched nothing (":*" is a Bash suffix), an allow rule with a glob in the MCP server part and a rule with text after the closing parenthesis were skipped, and Write(path) did not allow a write (only Edit and Read rules are checked against paths). On 2.1.357, three deny rules let the call through: Bash(git push * main:*) for a push to main, Read(/etc/hosts) for the system file, and Read($HOME/file). A dead deny rule blocks nothing.

## Bad example

```json
{ "permissions": { "allow": ["mcp__claude-flow__:*"], "deny": ["Grep(.env)", "Bash(git push * main:*)", "Read(/etc/**)", "Read($HOME/.ssh/**)"] } }
```

## Good example

```json
{ "permissions": { "allow": ["mcp__claude-flow__*"], "deny": ["Read(.env)", "Bash(git push * main*)", "Read(//etc/**)", "Read(~/.ssh/**)"] } }
```

## How to fix

Use the forms in the [permissions docs](https://code.claude.com/docs/en/permissions): `mcp__server` or `mcp__server__*` for a whole server, `Edit(path)` for writes and `Read(path)` for reads and searches, `//path` for an absolute path, `/path` for one in the project and `~/path` for your home folder. In a Bash rule with more than one wildcard, use `*` and leave out `:*`. `Bash(git push * :*)` can be read two ways: `Bash(git push * :**)` stops only pushes that start a refspec with a colon (deleting a branch), and `Bash(git push *)` stops every push.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line claude-permission-rule-dead -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file claude-permission-rule-dead -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "claude-permission-rule-dead": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.claude.com](https://code.claude.com/docs/en/permissions), read on 27 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/claude-permission-rule-dead.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
