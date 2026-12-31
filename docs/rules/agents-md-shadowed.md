# agents-md-shadowed

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| drift | warning | several files or the folder layout | no | yes |

## What it catches

Claude Code reads CLAUDE.md here and skips AGENTS.md.

An `AGENTS.md` with a `CLAUDE.md` or `.claude/CLAUDE.md` in the same folder or a folder above it, where none of those files brings the AGENTS.md in (an `@` import up to four hops deep, a symlink, or an identical copy). Claude Code reads AGENTS.md only when no CLAUDE.md sits in the working directory or above it, so here it reads CLAUDE.md alone. A CLAUDE.md with nothing in it, or only frontmatter or HTML comments, doesn't count: Claude Code still reads AGENTS.md then (2.1.357, 28 Dec 2026). A `CLAUDE.md` inside `.claude/rules` does count when it loads at the start. With a CLAUDE.md only in a folder in between, such as `a/CLAUDE.md` above `a/b/AGENTS.md`, a session started at the root still loads the AGENTS.md and one started in `a` doesn't, and the finding says so. When the only file in the way is a `CLAUDE.local.md`, the finding is `claude-local-hides-agents-md` instead. AGENTS.md files under template, example, fixture or temp folders, or inside a skill, are skipped. A CLAUDE.md beside it that is a near-copy of the AGENTS.md (more than 90% of their lines match) already gives Claude that content, so "import AGENTS.md" would load it twice; that pair is reported by [instruction-drift](instruction-drift.md) instead, with the advice to copy what's missing into AGENTS.md and replace CLAUDE.md with `@AGENTS.md`. Linting the AGENTS.md on its own is enough; the check looks at the folders around it.

It's a note for an AGENTS.md in another tool's folder (`.codex/`, `.antigravity/`, `.gemini/`, `.opencode/`, `.cursor/`, `.windsurf/`, `.kiro/`), since Claude skipping that file is probably what you want.

It's also a note when the CLAUDE.md is a link to a file asitis doesn't open: one that isn't markdown, such as `.rules`, or one outside the project folder. Claude Code skips the AGENTS.md unless that file is blank, missing or imports it (2.1.357, 28 Dec 2026), and asitis can't see which.

An AGENTS.md that a `.claude/rules` file in the same folder or above imports gets no finding: it loads through the rule, also when the rule has `paths`, which hold back the rule's own text and not its imports (2.1.357, 30 Dec 2026).

A CLAUDE.md or a rule that imports a file like `r.txt` or `.rules` keeps the warning, and the message starts with "Unless r.txt imports it". Claude Code follows the imports in such a file too (2.1.357, 30 Dec 2026), and asitis reads only markdown, so look in there first. The same goes for a subfolder's CLAUDE.md, whose imports load once Claude works there. A folder, an empty file, `package.json`, a lock file or a `tsconfig.json` doesn't count: nobody puts an import in one, though asitis can't check that.

An import by a name Claude Code doesn't load doesn't help either: with `@main.mdc`, a link to AGENTS.md, the warning stays.

## Why it matters

AGENTS.md is read by Claude Code only when no CLAUDE.md, .claude/CLAUDE.md or CLAUDE.local.md sits in the folder or above. Import it with the line @AGENTS.md in CLAUDE.md. Only make one a symlink to the other when both say the same thing, because the file you replace is gone.

## Bad example

```text
AGENTS.md     # the shared instructions, 180 lines, maintained by the team
CLAUDE.md     # "Prefer pnpm." (one line, added by one person)
```
Codex, Cursor and Copilot read AGENTS.md. Claude Code reads the one-line CLAUDE.md and never sees the 180 lines everyone else follows.

## Good example

```markdown
<!-- CLAUDE.md -->
@AGENTS.md

Prefer pnpm.
```

## How to fix

Put `@AGENTS.md` at the top of CLAUDE.md so Claude Code loads the shared file first, then the Claude-specific lines. Only make CLAUDE.md a symlink to AGENTS.md when both say the same thing, because the file you replace is gone. Or move what's in CLAUDE.md to AGENTS.md and delete it, in which case Claude Code (2.1.277 and later) reads AGENTS.md on its own. If you only need it working on your machine, type `/config` in Claude Code and set Project instructions to `claude-md-and-agents-md`, which reads both. A sentence such as "read AGENTS.md" in CLAUDE.md does not count: it does not load the file.

In a monorepo where people start Claude Code in a subfolder, the import is the weak spot: from `packages/api`, the root's `AGENTS.md` sits outside the start folder, so Claude Code asks once per project to approve it and loads it only after a yes, and `claude -p` (scripts, CI) never asks, so it loads there only if someone approved it interactively first. A symlink has no such step: a root `CLAUDE.md` that is a symlink to `AGENTS.md` loaded from a subfolder in `claude -p` on Claude Code 2.1.312 and 2.1.325. `asitis loads packages/api` shows which imports wait for that approval.

A nested AGENTS.md under a root CLAUDE.md needs its own fix. With `CLAUDE.md` at the root and `pkg/AGENTS.md` but no `pkg/CLAUDE.md`, Claude Code never loads `pkg/AGENTS.md`: not at start, and not after it reads a file in `pkg`. That holds even when the root CLAUDE.md is just `@AGENTS.md`, because the import loads only the root AGENTS.md. I tested it on 22 Dec 2026 with Claude Code 2.1.355, 6 of 6 runs. What works is a `pkg/CLAUDE.md` next to it with the line `@AGENTS.md`, or a `pkg/CLAUDE.md` that is a symlink to `pkg/AGENTS.md`: both loaded `pkg/AGENTS.md` once Claude read a file in `pkg`, 3 of 3 runs each. The finding for a nested file names only those two fixes. See [When Claude Code reads AGENTS.md](https://code.claude.com/docs/en/memory#when-claude-code-reads-agents-md).

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line agents-md-shadowed -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file agents-md-shadowed -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "agents-md-shadowed": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: How Claude remembers your project](https://code.claude.com/docs/en/memory), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/agents-md-shadowed.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
