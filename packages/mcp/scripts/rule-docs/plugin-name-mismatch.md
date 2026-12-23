## Catches
A marketplace entry whose `name` differs from the `name` in the plugin's own `plugin.json`. Skipped when another entry in the same marketplace lists the folder under its own name. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: the plugin installs under the entry's name, its skills and commands are namespaced with the manifest's name, and installing by the manifest's name fails with "not found in marketplace". `claude plugin validate --strict` passes it.

## Bad
```json
{ "plugins": [{ "name": "self-improving-agent", "source": "./plugins/si" }] }
```
with `"name": "si"` in `plugins/si/.claude-plugin/plugin.json`.

## Good
```json
{ "plugins": [{ "name": "si", "source": "./plugins/si" }] }
```

## Fix
Use one name in both files. Changing the entry's name breaks existing installs, so for a published plugin it can be better to leave it.
