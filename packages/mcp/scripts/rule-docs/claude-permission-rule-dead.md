## Catches
A rule in `permissions.allow`, `ask` or `deny` that Claude Code skips or that can never match:

- `mcp__server__:*`: `:*` is a suffix for Bash rules only, so after an MCP prefix it is a literal colon and matches no tool.
- An allow rule with a wildcard in the MCP server part (`mcp__*`, `mcp__git*__x`): skipped. Deny and ask rules may use it.
- Text after the closing parenthesis (`Bash(ls) x`): skipped as malformed.
- `Write(path)`, `NotebookEdit(path)`, `MultiEdit(path)`, `Glob(path)` or `Grep(path)` with a path: accepted, never matched, because Claude Code checks paths against `Edit(...)` and `Read(...)` rules. A deny rule of this kind blocks nothing.
- A `*` earlier in a Bash rule that ends in `:*` (`Bash(git push * main:*)`): the `:*` makes Claude Code compare everything before it as plain text, so the first `*` is a real asterisk.
- `Read(/etc/**)` or `Edit(/usr/local/**)`: in project settings one leading `/` is the project folder. Flagged for `etc`, `usr`, `home`, `root`, `proc`, `Users` and `Volumes`, and for `tmp` in `allow`, when the project has no such folder. `Read(/dist/**)` is fine.
- `Read($CLAUDE_PROJECT_DIR/**)` or `Read($HOME/.ssh/**)`: variables aren't expanded in rules.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026): `mcp__probe__:*` left the MCP call refused, as with no rule; `mcp__probe` and `mcp__probe__*` allowed it. `Write(out.txt)` did not allow the write and printed "is not matched by file permission checks".

Tested on 2.1.357 (27 December 2026): with `Bash(git push * main:*)` in `deny`, `git push origin main` ran; with `Bash(git push * main*)` it was refused. With `Read(/etc/hosts)` in `deny`, Claude read `/etc/hosts`. The `//` form was refused in `deny` and approved in `allow`. `claude -p` warns about the first one at startup. For the path rules it says nothing. Needs `--include config`.

## Bad
```json
{ "permissions": { "allow": ["mcp__claude-flow__:*"], "deny": ["Grep(.env)", "Bash(git push * main:*)", "Read(/etc/**)", "Read($HOME/.ssh/**)"] } }
```

## Good
```json
{ "permissions": { "allow": ["mcp__claude-flow__*"], "deny": ["Read(.env)", "Bash(git push * main*)", "Read(//etc/**)", "Read(~/.ssh/**)"] } }
```

## Fix
Use the forms in the [permissions docs](https://code.claude.com/docs/en/permissions): `mcp__server` or `mcp__server__*` for a whole server, `Edit(path)` for writes and `Read(path)` for reads and searches, `//path` for an absolute path, `/path` for one in the project and `~/path` for your home folder. In a Bash rule with more than one wildcard, use `*` and leave out `:*`.
