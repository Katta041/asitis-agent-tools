## Catches
A `.mdc` file that isn't under a `.cursor/rules/` folder. `.mdc` is Grok Build's (formerly Cursor) rule format, and "Project rules live in `.cursor/rules` as `.mdc` files" ([Grok Build rules docs](https://docs.grok.com/build/agents-window/rules)). A file like `.cursor/index.mdc` or `docs/.cursor/rules.mdc` looks like a rule, may even say `alwaysApply: true`, and is never applied.

Inside a `.cursor` folder it's a warning. Inside another agent folder (`.agents/rules/*.mdc`, say) it's a note: some repos keep the source there and copy it into `.cursor/rules` with a setup script. A `.mdc` anywhere else isn't reported: in the 23 Dec scan of the top 1,000 repos those were all content for other people (a Cursor plugin's `rules/` folder, a rules file a docs site offers for download, an integration package), not mistakes. Not reported: `.cursor/commands/` (it takes `.md` commands, and what Grok Build does with a `.mdc` there isn't documented), a folder that `.cursor/rules` symlinks to, a file whose name is already in `.cursor/rules` (a synced copy), and test, fixture, example or template folders. More than three in one folder give one finding with a count, on the first file that isn't a synced copy.

It's a note, too, when a folder between `.cursor/` and the file has both a README and a licence. That's another repository copied in whole, usually a library of rules to pick from.

## Bad
```text
.cursor/index.mdc
```

## Good
```text
.cursor/rules/index.mdc
```

## Fix
Move the file into `.cursor/rules/` (a subfolder there is fine). If a script copies it there on purpose, turn the rule off for that folder in `.asitisrc.json`.
