## Catches
A root `agents.md`, `Agents.md`, `claude.md`, `CLAUDE.MD`, `gemini.md` or `AGENTS.override.md` spelled with different case, and `.claude/claude.md`. Claude Code, Codex and Gemini CLI each join the exact file name to the folder and check that it exists. macOS and Windows ignore case in file names, so the file loads on the author's laptop. Linux doesn't, so CI, cloud agents and dev containers never see it.

What I checked on 23 Dec 2026: with Claude Code 2.1.355, a root `claude.md` and a root `CLAUDE.MD` loaded on the normal macOS disk and didn't load on a case-sensitive disk image. Codex looks up `AGENTS.md` with `dir.join("AGENTS.md")` (`codex-rs/core/src/agents_md.rs`), and Gemini CLI with `path.join(currentDir, filename)` (`memoryDiscovery.ts`). A docs page called `agents.md` in a subfolder isn't reported, and neither is a wrong-case file next to the correctly named one.

## Bad
```text
agents.md
```

## Good
```text
AGENTS.md
```

## Fix
`git mv agents.md AGENTS.md`. Git handles a case-only rename on macOS this way. If `CLAUDE.md` is a symlink to the old name, point it at the new one.
