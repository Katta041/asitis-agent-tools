# steering-file-case

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning | several files or the folder layout | no | yes |

## What it catches

A root instruction file with the wrong case (agents.md, claude.md), missed on Linux.

A root `agents.md`, `Agents.md`, `claude.md`, `CLAUDE.MD`, `gemini.md` or `AGENTS.override.md` spelled with different case, and `.claude/claude.md`. Claude Code, Codex and Gemini CLI each join the exact file name to the folder and check that it exists. macOS and Windows ignore case in file names, so the file loads on the author's laptop. Linux doesn't, so CI, cloud agents and dev containers never see it.

What I checked on 23 Dec 2026: with Claude Code 2.1.355, a root `claude.md` and a root `CLAUDE.MD` loaded on the normal macOS disk and didn't load on a case-sensitive disk image. Codex looks up `AGENTS.md` with `dir.join("AGENTS.md")` (`codex-rs/core/src/agents_md.rs`), and Gemini CLI with `path.join(currentDir, filename)` (`memoryDiscovery.ts`). A docs page called `agents.md` in a subfolder isn't reported, and neither is a wrong-case file next to the correctly named one.

## Why it matters

Claude Code, Codex and Gemini CLI look the file up by its exact name. On macOS and Windows file names ignore case, so agents.md still loads there; on Linux (CI, cloud agents, dev containers) it doesn't load at all. Tested with Claude Code 2.1.355 on a case-sensitive disk.

## Bad example

```text
agents.md
```

## Good example

```text
AGENTS.md
```

## How to fix

`git mv agents.md AGENTS.md`. Git handles a case-only rename on macOS this way. If `CLAUDE.md` is a symlink to the old name, point it at the new one.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line steering-file-case -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file steering-file-case -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "steering-file-case": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Codex docs: AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/steering-file-case.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
