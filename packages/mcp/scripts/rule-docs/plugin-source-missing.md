## Catches
A plugin entry in `marketplace.json` whose `source` is a folder that isn't in the repo, a path with `..`, or a path without `./`. A bare name is fine when `metadata.pluginRoot` is set, and that is the only form it applies to: `"./p"` with a `pluginRoot` still means `./p`. Remote sources (`github`, `url`, `npm`), submodules and gitignored folders are skipped. Also reads Codex's `.agents/plugins/marketplace.json` and `.cursor-plugin/marketplace.json`. Needs `--include config`.

Tested on Claude Code 2.1.357, 23 December 2026: `claude plugin validate --strict` passed a marketplace with a missing folder, and `claude plugin install` then failed with "Source path does not exist". Codex skips the entry and lists the others.

When the folder exists under another case (`./Plugins/p` for `plugins/p`) it's a warning: the install works on macOS and Windows and fails on Linux.

## Bad
```json
{ "metadata": { "pluginRoot": "./plugins" }, "plugins": [{ "name": "sso", "source": "./sso" }] }
```
The plugin is in `plugins/sso`, so this looks for `./sso` and the install fails.

## Good
```json
{ "plugins": [{ "name": "sso", "source": "./plugins/sso" }] }
```

## Fix
Write the path from the folder that holds `.claude-plugin/`, starting with `./`. Remove entries for plugins you've deleted.
