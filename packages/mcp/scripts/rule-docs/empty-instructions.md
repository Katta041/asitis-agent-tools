## Catches
A `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` or `.github/copilot-instructions.md` that is empty or only whitespace. Codex keeps an AGENTS.md only when its trimmed text isn't empty (`codex-rs/core/src/agents_md.rs`), and the other tools load nothing useful. Files in example, template and fixture folders are skipped.

## Bad
```text
AGENTS.md   (0 bytes)
```

## Good
```markdown
# Project

- Install with pnpm.
- Run pnpm test before you commit.
```

## Fix
Write the instructions, or delete the file.
