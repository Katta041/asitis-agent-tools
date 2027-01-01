# frontmatter-yaml

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | error, varies (see below) | one file | no | yes |

Severity: error; when the file parses once such values are quoted, which Claude Code does itself, a warning for a SKILL.md and a note for a Claude Code subagent, command or rule; a warning for a Copilot .instructions.md whose applyTo or paths Copilot CLI 1.0.129 still reads.

## What it catches

Frontmatter is not valid YAML.

Frontmatter that the YAML parser rejects. The message quotes the parser's reason and the line. The usual causes are a colon inside an unquoted value, a tab used for indentation, an unquoted value that starts with `*`, `&`, `@` or `[`, and a stray quote.

## Why it matters

The tool that reads the file drops the frontmatter or the whole file, so its fields have no effect. In Claude Code a rule then loads in every session and a subagent doesn't load. When a skill, subagent, command or rule fails to parse, Claude Code tries again with each unquoted value that holds ": " or a YAML character such as [ or * put in quotes, and usually reads it. A stricter reader may not, so for a skill that case is a warning.

## Bad example

```markdown
---
name: pr-review
description: Review a pull request. Use when: the user pastes a PR link or asks for a review.
---
```
The second `:` in the description starts a nested mapping as far as YAML is concerned, so the parser stops with "Nested mappings are not allowed in compact mappings". Claude Code recovers from this one: it retries the parse with such values quoted, and Claude Code 2.1.334 (checked 2 December 2026) listed a skill like this with its full description. Duplicate keys and tab indentation are fine there too. A reader with a strict YAML parser may still drop the name and description, so for a SKILL.md whose only problem is an unquoted `: ` the finding is a warning. Any other YAML error is still an error.

When the second try fails too, 2.1.357 (checked 28 December 2026) loads a rule as if it had no `paths`, lists a skill or command by the first line of its text, and doesn't load a subagent. An unquoted list item that starts with `*` does that:

```yaml
paths:
  - **/*.ts
```

Claude Code also ends the frontmatter at the first `---` it finds, so `description: fast --- and safe` loses the rest of the line and every field below it.

In a Copilot `.instructions.md` file, `applyTo: **/*.ts` without quotes is the same kind of error to YAML. Copilot CLI 1.0.129 reads it anyway (tested headless on macOS, 31 December 2026: it falls back to reading `applyTo` and `paths` line by line), so there the finding is a warning. VS Code and the cloud agent weren't tested on it, so the quotes are still worth adding. Other YAML errors in such a file stay errors.

## Good example

```markdown
---
name: pr-review
description: "Review a pull request. Use when: the user pastes a PR link or asks for a review."
---
```

## How to fix

Read the parser message in the finding; it names the line. Put values that contain `:`, `#`, quotes or a leading `*`, `&`, `@`, `[` or `{` in double quotes. Replace tabs with spaces. For a long description, use a block scalar:

```yaml
description: >-
  Review a pull request. Use when: the user pastes a PR link
  or asks for a review.
```

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line frontmatter-yaml -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file frontmatter-yaml -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "frontmatter-yaml": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Agent Skills specification](https://agentskills.io/specification), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/frontmatter-yaml.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
