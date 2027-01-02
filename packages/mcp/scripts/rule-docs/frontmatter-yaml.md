## Catches
Frontmatter that the YAML parser rejects. The message quotes the parser's reason and the line. The usual causes are a colon inside an unquoted value, a tab used for indentation, an unquoted value that starts with `*`, `&`, `@` or `[`, and a stray quote.

## Bad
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

## Good
```markdown
---
name: pr-review
description: "Review a pull request. Use when: the user pastes a PR link or asks for a review."
---
```

## Fix
Read the parser message in the finding; it names the line. Put values that contain `:`, `#`, quotes or a leading `*`, `&`, `@`, `[` or `{` in double quotes. Replace tabs with spaces. For a long description, use a block scalar:

```yaml
description: >-
  Review a pull request. Use when: the user pastes a PR link
  or asks for a review.
```
