### Fixed
- I hand-checked 217 findings on 16 small personal repos. Most of the noise came from a few rules, now quieter:
  - `stale-path` (1 of 6 real): `.gitignore` is read in every run now, not only with `--include config`, so a gitignored local file isn't reported. "e.g." and "If `a/b.config.ts` exists" are recognised (a trailing `\b` and the dots in a file name broke both). Text between generator markers (`<!-- X START -->` / `<!-- X END -->`) is skipped, and so is a missing folder whose parent holds three entries or fewer, since git keeps no empty folders.
  - `duplicate-rule` (4 of 12 real): lines ending in a colon are lead-ins at any length, and sibling sections that are alternatives (both named as cases, laid out with the same subsections, or the same step at the same position under two labels) aren't compared. A short non-instruction needs five words to be reported as a note.
  - `unknown-key`: a key already in the frontmatter is never suggested ("did you mean model?" next to `model:`), OpenCode agent fields are reported as OpenCode's, and a note that fits many files (`version:` in 18 SKILL.md files) is listed once with a count.
  - `sec-skill-network`: `nc` inside `'a\nb\nc'` is no longer netcat, and a SKILL.md at the repo root doesn't pull the repo's `tests/` into the skill scan.
  - `skill-description-vague`: "Lorem ipsum" named as something to detect isn't placeholder text.
  - `sec-safety-off`: a code block, or a flag in backticks that isn't an instruction, in a skill's docs pages is a note.

### Changed
- `frontmatter-yaml`: a SKILL.md whose only YAML problem is an unquoted `: ` in a value is a warning, not an error. Claude Code 2.1.334 retries the parse with the value quoted and loads the full description (checked headless on 2 December 2026); stricter readers may not.
