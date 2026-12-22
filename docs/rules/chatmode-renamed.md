# chatmode-renamed

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | note | one file | no | yes |

## What it catches

*.chatmode.md file.

A `*.chatmode.md` file. VS Code renamed chat modes to custom agents, and its [custom agent file reference](https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference) says "If you have `.chatmode.md` files, rename them to `.agent.md` and place them in a supported custom agent location." VS Code's default agent folders are `.github/agents` and `.claude/agents`; `.github/chatmodes` is read only through the deprecated `chat.modeFilesLocations` setting of the Local harness, which VS Code says it removes in February 2027. I haven't checked whether the default harness still loads these files, so this is a note.

## Why it matters

Chat modes are now custom agents; rename to .agent.md. VS Code reads .github/chatmodes only through a deprecated setting of its Local harness.

## Bad example

```text
.github/chatmodes/study-buddy.chatmode.md
```

## Good example

```text
.github/agents/study-buddy.agent.md
```

## How to fix

`git mv .github/chatmodes/study-buddy.chatmode.md .github/agents/study-buddy.agent.md`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line chatmode-renamed -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file chatmode-renamed -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "chatmode-renamed": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.visualstudio.com](https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/chatmode-renamed.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
