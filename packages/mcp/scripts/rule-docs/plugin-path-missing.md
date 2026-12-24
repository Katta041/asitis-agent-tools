## Catches
A `skills`, `commands`, `agents`, `hooks`, `mcpServers`, `lspServers` or `outputStyles` path in `plugin.json`, or in a marketplace entry, that can't load. Tested on Claude Code 2.1.357, 23 December 2026:

- without `./` in front, an `agents` entry that isn't a `.md` file, or a `hooks`, `mcpServers`, `lspServers` or `monitors` path that isn't a `.json` file: Claude Code refuses the whole plugin (error)
- a path that isn't there, or that leaves the plugin's folder: that part is dropped and the rest loads (warning)
- a `skills` entry that names a `SKILL.md` instead of its folder: that skill is dropped (warning)

In `.codex-plugin/plugin.json`, Codex ignores a path without `./`, with `..`, or that is just `./`, and writes that to its log only. It then uses the default folder, so I report it only when there is no default folder either. In `.cursor-plugin/plugin.json` only missing paths are reported. Skipped: gitignored paths, since a build may create them, and a `plugin.json` next to a marketplace whose plugins are all in other folders. Needs `--include config`.

`claude plugin validate` reports the `plugin.json` cases too. This rule is for repos and CI jobs without the Claude Code CLI, and for the Codex, Cursor and marketplace-entry cases it doesn't cover.

## Bad
```json
{ "name": "wiki", "commands": ["commands/init.md"], "agents": "./agents/" }
```
Either line on its own stops the plugin loading.

## Good
```json
{ "name": "wiki", "commands": ["./commands/init.md"] }
```
`agents/` is read without being listed.

## Fix
Start each path with `./`, relative to the plugin's folder. If it names the default folder, drop the key.
