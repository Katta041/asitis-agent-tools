# skill-field-ignored

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | warning, varies (see below) | several files or the folder layout | no | yes |

Severity: warning; a note when only Gemini CLI ignores it, since Gemini CLI asks you before it activates a skill.

## What it catches

disable-model-invocation in a skill that Codex, Cline or Gemini CLI loads too and ignores it.

A SKILL.md with `disable-model-invocation: true` that a second tool loads and that second tool ignores the field. The skill is manual-only in the tool you wrote it for and fair game for the model in the other one.

- Codex loads `.agents/skills` and `.codex/skills`. It reads `name`, `description` and `metadata.short-description` from the frontmatter and nothing else. I put a manual-only skill in `.agents/skills` and ran `codex debug prompt-input` (Codex 0.180.0, 23 Dec 2026): the skill was in the list Codex gives the model. With `policy: allow_implicit_invocation: false` in the skill's `agents/openai.yaml` it was gone from the list.
- Cline loads `.cline/skills` and `.clinerules/skills`, and also `.claude/skills` and `.agents/skills`. Its skills tool offered the model a manual-only skill from `.claude/skills` (tested with `@cline/core` 0.2.3).
- Gemini CLI loads `.gemini/skills` and `.agents/skills`, and keeps only `name` and `description`. It asks you before it activates a skill, so on its own this is a note.

A skill in `.claude/skills` isn't reported just because other tools exist. It counts for Codex only when `.agents/skills` (or the skill's folder in it) is a symlink to the same files, and for Cline only when the project has a `.clinerules` or `.cline` folder. Copilot, Grok Build (formerly Cursor) and OpenCode read `disable-model-invocation` themselves, so they are never named. The docs for Devin, Kiro and Antigravity, which also read `.agents/skills`, don't say what they do with it, so they aren't named either.

Not reported: a skill whose `agents/openai.yaml` sets `allow_implicit_invocation` to anything, a skill with no `description` (Codex doesn't load it), and skills under test, fixture, example and template folders. When more than three skills in one folder have the problem, one finding lists them.

What each tool does with the fields people use, from its docs or source on 23 Dec 2026. "unknown" means the docs don't mention the field and it wasn't tested:

| Tool | `disable-model-invocation` | `user-invocable` | `argument-hint` | `allowed-tools` | `model` | `context` | `paths` | `hooks` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/skills#frontmatter-reference) | honoured | honoured | honoured | honoured | honoured | honoured | honoured | honoured |
| [Codex](https://github.com/openai/codex/blob/11be221f5a8623e7a9e32b446a26106eec7ccca4/codex-rs/skills/src/parser.rs) | ignored | ignored | ignored | ignored | ignored | ignored | ignored | ignored |
| [Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) | honoured | honoured | honoured | honoured | unknown | unknown | unknown | unknown |
| [Grok Build Agents Window (Cursor)](https://docs.grok.com/build/agents-window/skills) | honoured | unknown | unknown | unknown | unknown | unknown | honoured | unknown |
| [Grok Build Terminal UI](https://docs.grok.com/build/features/skills-plugins-marketplaces) | honoured | honoured | honoured | ignored | ignored | ignored | honoured | ignored |
| [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/2c4e541ce7e0b0b01800f46a6c64c35a4c316979/packages/core/src/skills/skillLoader.ts) | ignored | ignored | ignored | ignored | ignored | ignored | ignored | ignored |
| [OpenCode](https://github.com/anomalyco/opencode/blob/0ba8cb07adf79ac1efe4325ba65aa33279d6b28e/packages/core/src/config/plugin/skill-file.ts) | honoured | ignored | ignored | ignored | ignored | ignored | ignored | ignored |
| [Cline](https://github.com/cline/cline/blob/9989d14323e87ca176c90916100e9437751b9129/sdk/packages/core/src/extensions/config/user-instruction-config-loader.ts) | ignored | ignored | ignored | unknown | unknown | unknown | unknown | unknown |
| [Devin CLI](https://docs.devin.ai/cli/extensibility/skills/creating-skills) | unknown | unknown | honoured | honoured | honoured | unknown | unknown | unknown |
| [claude.ai upload and Skills API](https://code.claude.com/docs/en/skills#using-skill-frontmatter-outside-claude-code) | rejected | rejected | rejected | honoured | rejected | rejected | rejected | rejected |

Only the first column is checked. Where `argument-hint` or `allowed-tools` is ignored you lose a hint or get an extra permission prompt, which isn't worth a warning. The last row matters when you upload a skill: any field marked rejected fails the upload.

In the 23 Dec scan of the top 1,000 repos, 104 skills in 25 repos had this, among them release and force-push workflows. Another 60 manual-only skills in `.agents/skills` already had the Codex file. Codex was run on all 164: it listed the 104 for the model and left out the 60.

## Why it matters

Codex, Cline and Gemini CLI don't read disable-model-invocation, so they offer the model a skill its author marked manual-only: a deploy or release skill can start without anyone asking for it. Codex takes the same setting from agents/openai.yaml in the skill's folder.

## Bad example

`.agents/skills/release/SKILL.md`, with no `agents/openai.yaml` beside it:
```markdown
---
name: release
description: Bump the version, tag it and publish to npm.
disable-model-invocation: true
---
```

## Good example

The same SKILL.md, plus `.agents/skills/release/agents/openai.yaml`:
```yaml
policy:
  allow_implicit_invocation: false
```
You can still start it in Codex with `$release`.

## How to fix

For Codex, add `agents/openai.yaml` to the skill's folder with the policy above ([Codex skills docs](https://learn.chatgpt.com/docs/build-skills)). Cline and Gemini CLI have no manual-only setting: keep the skill out of the folders they read, or turn it off there. In Cline that writes `disabled: true` to the frontmatter; in Gemini CLI it's `gemini skills disable <name> --scope workspace`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line skill-field-ignored -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file skill-field-ignored -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "skill-field-ignored": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Codex docs: Build skills](https://learn.chatgpt.com/docs/build-skills), read on 23 December 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/skill-field-ignored.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
