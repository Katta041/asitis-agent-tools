## Catches
A `CLAUDE.md` next to a plugin's `.claude-plugin/plugin.json`, in a subfolder of the repo. The Claude Code plugin reference says "A `CLAUDE.md` at the plugin root isn't loaded as context, and `claude plugin validate` warns when it finds one" ([manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference)). People who install the plugin never get it. It still loads for someone working in that folder of the repo, which is why it's easy to think it works.

A plugin at the repo root isn't reported: its `CLAUDE.md` is also the repo's own instructions file. In a plugin copied whole into a skills folder (`.claude/skills/<name>/`) it's a note, since the file is there for the plugin's own developers.

## Bad
```text
plugins/review/.claude-plugin/plugin.json
plugins/review/CLAUDE.md      # "Always run the linter before reviewing"
```

## Good
```text
plugins/review/.claude-plugin/plugin.json
plugins/review/skills/review/SKILL.md
```

## Fix
Move instructions that users of the plugin need into a skill (`<plugin>/skills/<name>/SKILL.md`), an agent or a command. Keep the `CLAUDE.md` only if it's for people developing the plugin.
