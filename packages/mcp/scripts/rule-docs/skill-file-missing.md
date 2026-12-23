## Catches
A skill that points at a file it should ship, when that file is not in the skill's folder. Two kinds of pointer are checked:

- A relative link from SKILL.md, or from a page SKILL.md links to, into the skill's own files: `references/`, `scripts/`, `assets/`, `templates/`, `examples/`, a folder the skill has, or a file next to SKILL.md in a skill that ships other files. In SKILL.md this replaces `broken-link` for those links, so each missing path is reported once.
- A command that runs a script by a relative path, in a shell code block or a code span: `python scripts/x.py`, `python3`, `node`, `bash`, `sh`, `bun`, `uv run`, `npx tsx`, `./scripts/x.sh`, and `${CLAUDE_SKILL_DIR}/scripts/x.sh` or `{baseDir}/scripts/x.sh`. A bare path is reported only when the skill has its first folder (it ships a `scripts/` folder, just not this script), and when the path isn't there from any folder above the skill either, so a project skill can still run the repository's own `scripts/build.py`.

Not reported: placeholders (`scripts/<name>.py`, `your-script.py`), a path the skill says to create, write, save or generate, a run the lines just above (or the top of the same shell block) say to copy into the project first ("copy `references/check.py` into `./scripts/`", when the skill ships `check.py` somewhere else or the copy names both the file and the folder), a path behind `[ -f ... ]`, gitignored paths, build output, runs after a `cd` to another folder, blocks that work on a project (`tests/`, `src/`, `docker build`, `kubectl`), examples in prose ("e.g."), code inside a `markdown` code block (and everything after an example SKILL.md, whose inner fences rarely nest right), `${CLAUDE_PLUGIN_ROOT}` paths, a `$SKILL_DIR` the file sets itself, files rendered from a template next to them (`x.md.j2`), a file another copy of the same skill in the repository has (a build fills it in), pages under `assets/`, `templates/` or `examples/`, and skills under test, fixture, template and translation folders (`docs/ja-JP/skills/`).

## Bad
````markdown
## Fill a form

```bash
python scripts/fill_form.py input.pdf data.json output.pdf
```

Field types are listed in [references/forms.md](references/forms.md).
````
The skill folder has `SKILL.md` and `scripts/analyze_form.py`, nothing else. When I tried this with Claude Code 2.1.355 on 23 December 2026, a skill that said to run a missing `scripts/hello.sh` failed with `bash: scripts/hello.sh: No such file or directory` (exit 127) in 2 of 2 runs, and the same skill with the script present ran it from the skill's folder in 2 of 2 runs.

## Good
```text
my-skill/
  SKILL.md
  references/forms.md
  scripts/fill_form.py
```

## Fix
Copy the missing file into the skill folder, or remove the step or link that names it. If another skill ships the script, name that skill instead of running its path from here.
