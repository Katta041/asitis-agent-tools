## Catches
A `*.chatmode.md` file. VS Code renamed chat modes to custom agents, and its [custom agent file reference](https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference) says "If you have `.chatmode.md` files, rename them to `.agent.md` and place them in a supported custom agent location." VS Code's default agent folders are `.github/agents` and `.claude/agents`; `.github/chatmodes` is read only through the deprecated `chat.modeFilesLocations` setting of the Local harness, which VS Code says it removes in February 2027. I haven't checked whether the default harness still loads these files, so this is a note.

## Bad
```text
.github/chatmodes/study-buddy.chatmode.md
```

## Good
```text
.github/agents/study-buddy.agent.md
```

## Fix
`git mv .github/chatmodes/study-buddy.chatmode.md .github/agents/study-buddy.agent.md`.
