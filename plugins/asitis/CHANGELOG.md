# Changelog

All notable changes to the AsItIs Claude Code plugin are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the plugin uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.6.0] - 2027-01-01

### Changed
- `/asitis:md-loads` and `/asitis:md-budget` follow what Claude Code 2.1.357, Codex CLI 0.179.0, Copilot CLI 1.0.129 and Gemini CLI 0.74.1 load, as tested headless on macOS. Copilot and Gemini CLI totals go up in some projects.
- They read two values from `.codex/config.toml` and five keys from `.gemini/settings.json`, and show nothing else from those files.
- The warning about long files that load later says the limit depends on the model, and has a separate one for a subfolder AGENTS.md.

### Fixed
- Imports, rules that import files with `paths`, and load order match Claude Code 2.1.357 more closely.
- The file question in `load_plan` no longer fails in a project that isn't a Git repository.

## [0.5.1] - 2026-12-31

### Fixed
- False alarms in `stale-path`, `dead-command`, `duplicate-across-files`, `import-outside-root` and `frontmatter-bom`. Many are notes now.
- An AGENTS.md that a rule imports is no longer reported as skipped.
- Imports Claude Code doesn't load because of the file's name (`.mdc`, `.mdx`, `.markdown`, `.png`, `.tpl` and others) aren't in the token budget. `/asitis:md-lint` warns about the first three.

## [0.5.0] - 2026-12-30

### Added
- `load_plan` takes a `file`, and answers whether each agent loads it, when, and what's stopping it if not.
- `/asitis:md-lint` reports two subagents with the same name.

### Fixed
- A rule with `paths: src/**` works in a monorepo. Earlier versions called it dead and could tell you to delete it, so check whether you did.
- A rule folder full of brace patterns could crash the server. It now stops counting and says what it didn't check.
- Frontmatter that isn't valid YAML is judged by what Claude Code 2.1.357 does with it.
- An AGENTS.md beside a CLAUDE.md that links to a file AsItIs doesn't open is "depends", with a note from lint, instead of a yes or a no.
- `load_plan` and `context_budget` follow Copilot's current default, which reads CLAUDE.md, GEMINI.md and `.claude/rules` too, and say that Gemini CLI waits until you trust the folder.
- A fix from `load_plan` no longer suggests copying a skill, or a link when the other agent would ignore what keeps the skill in check.

### Changed
- `context_budget` totals for Copilot rise in many repos, because it now counts CLAUDE.md, GEMINI.md and `.claude/rules`, and for Claude Code they can go up or down with no file changed, and a few findings are notes now. The main changelog has the list.
- 0.4.18 suggested a symlink for a CLAUDE.md and an AGENTS.md with different text, which loses the text of the one you replace. If you did that, look in your Git history.

## [0.4.18] - 2026-12-27

### Fixed
- Skills reached through two links to the same folder are counted as loaded.
- A few false alarms are gone, and repeated findings are grouped. I haven't measured the accuracy of this version.

### Changed
- The bundled server and CLI are `@asitis/mcp` 0.4.18. No MCP tool was added or renamed; `lint_steering` groups repeats and `load_plan` words how sure it is differently.

## [0.4.17] - 2026-12-26

### Fixed
- `/asitis:md-lint` has far fewer false alarms on repos it hasn't seen, mostly frontmatter that Claude Code reads fine and code blocks in nested lists.

### Changed
- In a folder with no steering files it says that, instead of `Linted 0 files`.
- The bundled server and CLI are `@asitis/mcp` 0.4.17. The MCP tools are the same as in 0.4.16.

## [0.4.16] - 2026-12-23

### Added
- `/asitis:md-lint` reports a skill marked `disable-model-invocation: true` that Codex, Cline or Gemini CLI also loads and ignores the field in.
- `/asitis:md-lint config` checks MCP configs for servers that never start, and plugin and marketplace manifests for paths and sources that don't load.

### Fixed
- MEMORY.md is measured against 25,000 characters, the limit Claude Code applies, instead of 25,600 bytes.

### Changed
- The bundled server and CLI are `@asitis/mcp` 0.4.16. The MCP tools are the same as in 0.4.15.

## [0.4.15] - 2026-12-23

### Fixed
- `/asitis:md-lint` no longer reports `skill-file-missing` for a script the skill says to copy into the project first.

### Changed
- The bundled server and CLI are `@asitis/mcp` 0.4.15. The bundled CLI has `asitis budget --base <ref>`, the token change since a commit; the MCP tools are the same as in 0.4.14.

## [0.4.14] - 2026-12-23

### Added
- `/asitis:md-lint` reports Claude Code config that loads and does nothing: removed or wrong-case tool names, hooks in a shape Claude Code skips, unknown hook events, permission rules that can't match and subagent skills that aren't there. Settings files need `/asitis:md-lint config`, which now also reads `.claude/settings.json` in subfolders and plugin `hooks/hooks.json`.
- Steering files no tool loads: a loose `.claude/skills/x.md`, a `skill.md` or root `claude.md` in the wrong case, a `.mdc` outside `.cursor/rules`, Copilot files missing their suffix, a plugin's own CLAUDE.md.
- `skill-file-missing`: a skill links to or runs a file it doesn't ship. In SKILL.md it replaces the `broken-link` finding for those links.
- REVIEW.md checks from the Code Review docs, `kiro-steering-size`, and Copilot CLI's `.copilot/skills` and `.copilot/mcp-config.json`.

### Fixed
- The `context_budget` tool no longer shows an absolute path for a file over the size limit.

### Changed
- The bundled server and CLI are `@asitis/mcp` 0.4.14.

## [0.4.13] - 2026-12-23

### Fixed
- `/asitis:md-lint` no longer says `@guide.md:` or `@guide.md.` loads nothing: Claude Code 2.1.339 and later load it (checked on 2.1.355).
- Fewer false alarms from `/asitis:md-lint`, all from real repos (see the `@asitis/mcp` changelog): JSDoc and field lists read as repeated rules, AGENTS.md files that only point to CLAUDE.md, docs-builder heading ids, links in project templates and placeholder links, zero-width characters in translated docs, npm subpath imports, another tool's plugin keys and deliberate YAML comments.

### Changed
- The bundled server and CLI are `@asitis/mcp` 0.4.13.

## [0.4.12] - 2026-12-22

### Fixed
- Fewer false alarms from `/asitis:md-lint` and the `sends` tool, all from real repos (see the `@asitis/mcp` changelog): generator banners read as hidden instructions, sample keys under a VULNERABLE comment, deny lists read as credential theft, `jq -nc` read as netcat, personal `@CLAUDE.local.md` imports, Do/Don't example pairs, `*.instructions.md` files that aren't VS Code instruction files, and a GET reported as a send.
- Security findings in test folders and in a security skill's reference pages are notes.

### Changed
- The `sends` tool's evasion check is off unless you pass `all: true`, and is info when on.
- The bundled server and CLI are `@asitis/mcp` 0.4.12.

## [0.4.11] - 2026-12-22

### Added
- The bundled server has an eighth tool, `sends`: every outside host the project's agent setup can send data to (skills, hooks, MCP servers, gateways, OTel exporters), with file and line. Read-only, project folder only. See the `@asitis/mcp` changelog.
- `/asitis:md-loads` takes `grok-tui` for the Grok Build Terminal UI (Cursor was renamed Grok Build).

### Fixed
- Fewer false alarms from `/asitis:md-lint` on a first run: on 30 repos it hadn't seen, 55 of 84 errors and warnings were real before and 55 of 58 are now (`stale-path`, `duplicate-rule`, `broken-link`, `missing-frontmatter`, `sec-safety-off`).
- A nested AGENTS.md under a root CLAUDE.md: the finding now says Claude Code never loads it (tested 22 Dec 2026, Claude Code 2.1.355) and gives the fix that does load it, a CLAUDE.md next to it with `@AGENTS.md`, or a symlink.

### Changed
- The bundled server and CLI are `@asitis/mcp` 0.4.11.

## [0.4.10] - 2026-12-14

### Fixed
- Fewer false positives from `/asitis:md-lint`: `dead-command` finds make targets in Makefiles in subfolders and skips commands after a `cd`, and `sec-remote-exec` no longer fires on `python3 - "$FILE" <<'EOF'` (see the `@asitis/mcp` changelog).

### Changed
- The bundled server and CLI are `@asitis/mcp` 0.4.10.

## [0.4.9] - 2026-12-08

### Added
- `/asitis:md-lint` lints Kiro steering files under `.kiro/steering/`, and `/asitis:md-loads` takes `kiro` as a tool.

### Fixed
- The server died at start (`CONNECTION_CLOSED`, `ERR_ACCESS_DENIED` for `/var`) when the plugin folder was reached through a symlink, as it is on macOS when `CLAUDE_CONFIG_DIR` is under `/var/folders`. `server/launch.mjs` now grants the plugin folder's real path too and starts the server by its real path. Seen on Node 22, 24 and 26.
- Fewer false positives from `/asitis:md-lint` on small repos: `stale-path`, `duplicate-rule`, `unknown-key`, `sec-skill-network`, `skill-description-vague` and `sec-safety-off` (see the `@asitis/mcp` changelog).

### Changed
- The bundled server and CLI are `@asitis/mcp` 0.4.9.

## [0.4.8] - 2026-11-24

### Fixed
- `/asitis:md-lint` and `/asitis:md-budget` no longer count an `@import` that sits right under a tag line such as `<role>` as loaded. Claude Code leaves it as plain text, and the lint now says so.
- `stale-path` reports far fewer paths that were never meant to be in the repo (run output, local config, placeholders, files from another repo). On the 71-repo corpus it went from 114 findings to 20, keeping all 17 real ones.
- The server did not start when `CLAUDE_PROJECT_DIR` was a symlink (for example `~/code/app` pointing at a folder on another disk). Node's permission model checks a read against the folder as granted and does not follow the link, so the server could not even read its root. `server/launch.mjs` now grants the folder the link points to as well, and keeps `--root` as Claude Code gave it, so paths in either form work. Nothing outside the project becomes readable.

### Changed
- The bundled server and CLI are `@asitis/mcp` 0.4.8, built with MCP SDK 1.32.2.

## [0.4.7] - 2026-11-19

### Changed
- `.mcp.json` no longer passes `${CLAUDE_PROJECT_DIR}`. `server/launch.mjs` reads the project folder from the `CLAUDE_PROJECT_DIR` environment variable that Claude Code sets (or the folder it was started in) and adds the same `--allow-fs-read` grant and `--root` as before. The server's command line is unchanged; the plugin directory only accepts `${CLAUDE_PLUGIN_ROOT}` in it.
- README: a plain first paragraph, how to install from Claude's plugin directory (`asitis@synced`), and where the minified bundles come from.
- README: a troubleshooting row for `Linted 0 files` when Claude Code was started in a subfolder, and the notes about pre-0.2.1 plugin options and the pre-0.2.5 footer default are gone.
- The bundled server and CLI are `@asitis/mcp` 0.4.7, the same code as 0.4.6.

## [0.4.6] - 2026-11-18

### Fixed
- The bundled server and CLI are `@asitis/mcp` 0.4.6. `/asitis:md-lint` no longer reports invisible characters that Khmer, Thai, Indic and Hebrew text needs, or a comment that says something "breaks silently" as a hidden instruction.

## [0.4.5] - 2026-11-17

### Security
- `hooks/guard.mjs` escapes file names in `systemMessage`, `permissionDecisionReason` and `additionalContext`, and the text of its own error lines, with the rules in `packages/mcp/src/escape.ts`: control, bidi and invisible characters become `\u` escapes, a name with anything but plain path characters is quoted, and names are cut at 120 characters.
- Codex: `codex.mcp.json` runs `npx --prefix=~/ -y @asitis/mcp@0.4.5`, so npx never runs a `node_modules/@asitis/mcp` or reads an `.npmrc` that the project commits. The Claude Code plugin is unchanged: it already runs the bundled server.
- `commands/md-fix.md`: `allowed-tools` lists `Read(**/*.md)`, `Edit(**/*.md)` and the same for `*.mdc`, `.cursorrules`, `.windsurfrules` and `.clinerules`, instead of bare `Read` and `Edit`. Checked with `claude -p` 2.1.325: the CLAUDE.md fixes applied, an Edit to `notes.txt` in the same session was denied (it went through with the old list).

## [0.4.4] - 2026-11-17

### Added
- The bundled server is `@asitis/mcp` 0.4.4. `/asitis:md-lint` now reports `stale-path`, a repo path in backticks that no longer exists, with no extra file reads. `/asitis:md-lint config` also runs `dead-command`, which reads `package.json` and Makefile files to find commands whose script or target is gone.

## [0.4.3] - 2026-11-16

### Added
- Skill `steering-check`: picks `lint_steering`, `load_plan`, `context_budget` or `suggest_fixes` from a plain question. Codex uses the same plugin folder through `.codex-plugin/plugin.json`.

### Changed
- Manifest: `license`, an icon, documentation, support, privacy and terms links, and a description that names `/asitis:md-lint`, `/asitis:md-loads`, `/asitis:md-budget` and `/asitis:md-fix`. The bundled server is `@asitis/mcp` 0.4.3.

## [0.4.2] - 2026-11-16

### Changed
- The bundled server is `@asitis/mcp` 0.4.2. Nothing changes inside Claude Code; the release fixes plain `npx -y @asitis/mcp` for other MCP clients.

## [0.4.1] - 2026-11-15

### Fixed
- The bundled server is `@asitis/mcp` 0.4.1. `/asitis:md-loads` no longer says Claude Code ignores imports in a CLAUDE.md above the folder you start in: they wait for Claude Code's one-time approval of imports from outside the start folder, and `claude -p` loads them only after someone has approved them interactively. It also stops claiming there is a CLAUDE.md when only a CLAUDE.local.md hides AGENTS.md.

## [0.4.0] - 2026-11-15

### Added
- `/asitis:md-loads [folder] [tool]`: what each agent loads when a session starts in a folder, what loads later, what gets cut and what is never read, through the new `load_plan` tool.

### Changed
- The bundled server is `@asitis/mcp` 0.4.0. `/asitis:md-lint` picks up the new monorepo, skill and secret rules and the hidden-instruction phrases in nine more languages; with `config` it also runs the leak audit, which reads `.gitignore` files, `.cursor/cli.json` and the first 4 KB of `<uuid>.jsonl` files. It reports an `@import` that loads nothing because of punctuation after it (`@guide.md:`) or a `(` before it, follows imports inside imported files 4 hops deep, and treats `<!-->` as an empty comment. `/asitis:md-budget` uses the same load model as `/asitis:md-loads` and stops counting imports that don't load. `/asitis:md-fix` leaves out an edit whose diff would show a key. On a repo too big to search in full, `/asitis:md-lint` lints what it found and says so. Fewer false positives on real repos (see the `@asitis/mcp` changelog). See the `@asitis/mcp` changelog.

## [0.3.0] - 2026-10-15

### Added
- `/asitis:md-fix`: shows the fixes `suggest_fixes` finds as a diff, asks, and applies only the ones you accept, one Edit per change.
- The `asitis` CLI is bundled next to the server (`server/asitis.mjs`, pinned in `server/VERSION`).

### Changed
- The bundled server is `@asitis/mcp` 0.3.0: drift checks, `.asitisrc.json` config and suppression comments, and the opt-in skill and agent config scans (see the `@asitis/mcp` changelog).
- `/asitis:md-lint` says how to run the skill and config scans when you want them. They are off unless you ask.
- `/asitis:md-fix` describes whitespace-only fixes in one line instead of showing a diff of an invisible change.
- The guard no longer asks before an edit that only removes trailing spaces or tabs that cannot be a hard line break, or adds a final newline. Those edits do not change how the file renders, and they are the safe fixes `/asitis:md-fix` applies. It still asks before removing a two-space line break inside a paragraph, and before any whitespace change in code blocks or frontmatter.

## [0.2.5] - 2026-10-14

### Changed
- The bundled server is `@asitis/mcp` 0.2.5. `/asitis:md-lint` now reports short repeated rules and "Use X" next to "Never use X", and the model now sees the formatted, labelled results (see the `@asitis/mcp` changelog). `/asitis:md-budget` follows what each tool really loads and warns about a missing `@import`.
- The asitis.app line in tool results is now off by default. Set `ASITIS_MCP_FOOTER=1` in the `env` block of your Claude Code settings to show it.

### Fixed
- Guard hook: on a file with mixed line endings, or a CRLF file whose first 4,096 characters have no line break, any Edit rewrites every line ending. The guard now says so and tells Claude to ask you, instead of advising a retry with an Edit that cannot avoid it.
- Guard hook: a whole-file reformat is caught when it comes through Edit or MultiEdit (more than half the lines, at least 5), and through Write on small files too (more than 30%, at least 3 lines; the old check skipped files of 20 lines or fewer). Lines count as kept only in their original order, so a reordered file counts as rewritten. For these, Claude is told to ask you rather than retry with a large Edit.
- Guard hook: a lost hard line break is reported even when the words on that line also change ("Violets are blue  " to "Violets are purple").
- Guard hook: no more false "removes the byte order mark" on Write. Claude Code's Write keeps an existing BOM.
- Guard hook: ASITIS_GUARD_MODE now wins over the old CLAUDE_PLUGIN_OPTION_GUARD_MODE, an empty plugin option is ignored, and an invalid value names the variable you set.
- Guard hook: runs on Node 12 and later instead of failing with a syntax error on Node 12. The README now says that without `node` on your PATH the guard cannot run.
- Guard hook: in headless runs Claude Code labels a guard denial "hook error"; the message now starts "AsItIs guard flagged this change on purpose (a guard decision, not a failure)", or "blocked" in deny mode.

## [0.2.4] - 2026-10-14

### Changed
- The bundled server's output is easier to read (see the `@asitis/mcp` changelog).
- `/asitis:md-lint` asks for a short report: totals first, hidden-content findings next, then errors and warnings as `path:line rule: message`, notes in one line. `/asitis:md-budget` asks for one line per tool, largest first, and stops early when nothing loads every session.
- Guard hook messages: correct plurals ("2 lines", not "2 line(s)"), no doubled parentheses, and for an Edit on a file with mixed line endings it says that Claude Code's Edit writes the whole file with one style, and advises asking the user instead of retrying.
- README: update and uninstall steps (`claude plugin update asitis@asitis`, `claude plugin uninstall asitis@asitis`), a first-run step, and absolute links that work on marketplace pages.

## [0.2.3] - 2026-10-14

### Fixed
- Windows: the server could read nothing when Claude Code passed the project folder as an 8.3 short path (`C:\Users\RUNNER~1\...`) or in a different case than the one on disk. Every read failed with "is a symlink that resolves outside the allowed folder". The root and the files it contains are now compared in the same form. Links that resolve outside the project, `.env` files and `.claude/settings*.json` are still refused, and the project folder can still contain the plugin folder.

### Changed
- The bundled server is `@asitis/mcp` 0.2.3.

## [0.2.2] - 2026-10-14

### Fixed
- The guard hook's own time budget is 6 s instead of 7 s and now counts from the moment the hook process starts. Node start-up and the work the budget cannot interrupt (reading and decoding a file of up to 16 MB) used to fall outside it, so on a slow machine the check could run into Claude Code's 10 s hook timeout, which lets the change through. The guard now always answers first: it asks, or blocks in `deny` mode.
- The guard's fail-closed test is deterministic: it lowers the budget through `ASITIS_GUARD_BUDGET_MS` (which can only lower it) instead of measuring wall-clock time.

### Changed
- The bundled server is `@asitis/mcp` 0.2.2, which adds MCP Registry metadata and no behaviour changes.

## [0.2.1] - 2026-10-13

### Fixed
- Installing the plugin no longer prints "2 userConfig options not yet set". Claude Code reports every plugin option the user has not saved, even one with a default, so the plugin now declares none and reads environment variables instead: `ASITIS_GUARD_MODE` (`ask`, `deny` or `off`) for the guard and `ASITIS_MCP_FOOTER=0` to hide the footer. Set them in the `env` block of your Claude Code settings. If you set `guard_mode` or `footer` with `/plugin configure`, set the variable instead.
- The guard's trailing-whitespace check names the exact lines it would strip, and aligns the old and new text line by line first. Of two identical lines, only the one that loses its trailing spaces is reported, and deleting a line whose twin stays elsewhere is no longer reported as stripping. ([#4](https://github.com/Katta041/asitis-agent-tools/issues/4))
- `lint_steering` no longer reports a hidden instruction for a comment that only names a product, such as Claude Code, or has "claude" in a URL. ([#2](https://github.com/Katta041/asitis-agent-tools/issues/2))
- `lint_steering` compares whole list items and sentences for duplicate rules and skips markup-only lines such as `</details>`, so wrapped lines and closing tags are no longer reported as duplicates. ([#3](https://github.com/Katta041/asitis-agent-tools/issues/3))

### Changed
- The bundled server is `@asitis/mcp` 0.2.1.

## [0.2.0] - 2026-10-03

### Fixed
- The MCP server now starts when the plugin folder is inside the project folder (the "try it with `--plugin-dir`" layout and contributors working in the repository) and when a session starts in the home folder. Node's permission model denied the outer folder when a folder inside it was also allowed; the new launcher drops the redundant nested grant, and `.mcp.json` lists the project folder first.
- A root folder that Node will not let the server read is no longer reported as "Root folder not found". The message names the folders involved and how to fix the flags.
- `outline` finds the first heading of files that start with a BOM (UTF-8 and UTF-16).
- YAML errors in frontmatter are reported on the line where they are, not always on line 2.
- `context_budget` counts only the skills, commands and subagents Claude Code loads every session (`.claude/skills/`, `.claude/commands/`, `.claude/agents/`). Nested `.claude/skills/` folders and other `SKILL.md` files are listed as not loaded.
- The guard hook simulates `Edit` and `MultiEdit` the way Claude Code writes them (one line-ending style for the whole file), so an edit that rewrites the line endings of a mixed-EOL file is caught.

### Security
- `lint_steering`, `outline`, `find_steering_files` and `context_budget` quote and escape YAML keys, values, headings, link targets and file names, and say that quoted text comes from the files. A repository can no longer forge report lines with line breaks, bidi or zero-width characters. File names with such characters get an `unsafe-path` warning.
- Hidden-content checks also catch the `[//]: # (...)` comment idiom and the HTML `hidden` attribute.
- The guard hook fails closed on its own time budget (7 s, inside Claude Code's 10 s hook timeout) and on files over 16 MB: it asks, or blocks in `deny` mode, instead of letting the change through unchecked.
- An unknown `guard_mode` is treated as `deny` and the guard says so.

### Added
- Lint rules from the Agent Skills spec and the Claude API skill rules: reserved words "anthropic" and "claude" in a skill name, XML tags in a name or description, and a warning for a SKILL.md body over about 5,000 tokens. A description over 1,024 characters is now an error.
- On Node older than 22.13 the plugin prints one line, "AsItIs needs Node 22.13 or later; you have X", instead of Node's "bad option: --permission".

### Changed
- Less lint noise: repeated bold labels and short list items under different headings are not duplicate rules; an HTML comment inside inline code is not hidden; `@scope/package` names are not broken imports in AGENTS.md and only a note in CLAUDE.md.
- The plugin is shown as "AsItIs" in the Claude Code plugin list.

## [0.1.0] - 2026-10-01

### Added
- Plugin manifest, listed in the repository's marketplace (`claude plugin marketplace add Katta041/asitis-agent-tools`, then `claude plugin install asitis@asitis`).
- The `@asitis/mcp` 0.1.0 server, vendored and pinned by SHA-256, started under Node's permission model with read access to the plugin and project only.
- `markdown-byte-clean` skill: minimal edits, no whole-file rewrites, frontmatter, line endings, BOM and trailing spaces kept.
- `/asitis:md-lint` and `/asitis:md-budget` commands.
- Optional PreToolUse accident guard for Write, Edit and MultiEdit, with `ask`, `deny` and `off` modes. It fails closed on malformed input and is documented as an accident guard, not a security boundary.

[0.2.5]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Katta041/asitis-agent-tools/compare/12b43a6...v0.2.0
[0.1.0]: https://github.com/Katta041/asitis-agent-tools/commit/12b43a6
