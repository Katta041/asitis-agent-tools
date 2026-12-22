## Catches
A rule in `permissions.allow`, `ask` or `deny` that Claude Code skips or that can never match:

- `mcp__server__:*`: `:*` is a suffix for Bash rules only, so after an MCP prefix it is a literal colon and matches no tool.
- An allow rule with a wildcard in the MCP server part (`mcp__*`, `mcp__git*__x`): skipped. Deny and ask rules may use it.
- Text after the closing parenthesis (`Bash(ls) x`): skipped as malformed.
- `Write(path)`, `NotebookEdit(path)`, `MultiEdit(path)`, `Glob(path)` or `Grep(path)` with a path: accepted, never matched, because Claude Code checks paths against `Edit(...)` and `Read(...)` rules. A deny rule of this kind blocks nothing.

Tested with `claude -p` on Claude Code 2.1.355 (23 December 2026): `mcp__probe__:*` left the MCP call refused, as with no rule; `mcp__probe` and `mcp__probe__*` allowed it. `Write(out.txt)` did not allow the write and printed "is not matched by file permission checks". Needs `--include config`.

## Bad
```json
{ "permissions": { "allow": ["mcp__claude-flow__:*"], "deny": ["Grep(.env)"] } }
```

## Good
```json
{ "permissions": { "allow": ["mcp__claude-flow__*"], "deny": ["Read(.env)"] } }
```

## Fix
Use the forms in the [permissions docs](https://code.claude.com/docs/en/permissions): `mcp__server` or `mcp__server__*` for a whole server, `Edit(path)` for writes and `Read(path)` for reads and searches.
