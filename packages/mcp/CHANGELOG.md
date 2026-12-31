# Changelog

All notable changes to `@asitis/mcp` are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed
- `load/claude.ts` plans folder by folder in the order Claude Code 2.1.357 sends files, and keeps one list of files already dealt with. Order within a rules folder is still a guess: it follows the disk.
- `limits.ts`: `claudeOnDemandChars` (40,000), `claudeOnDemandCharsLarge` (150,000) and `claudeSubfolderAgentsChars` (99,800), with the runs they come from.
- `load/why.ts` looks at every way in instead of the first.

### Fixed
- `claude-imports.ts` finds Claude Code's imports. 178 recorded forms are in `test/data/claude-imports-2.1.357.json`; 0.5.1 got 94 of them. Gemini CLI and Copilot still go through `extractImports`.
- `expandImports` holds back a file with `paths` that a rule imports, until its own pattern matches.
- Links to files that aren't `.md` are listed but never opened.
- `claude-fields.ts` handles an unquoted `!` in `paths` as YAML does.

I ran Codex CLI 0.179.0 (`codex exec`, macOS) on 2,000 made-up repos and 59 public ones and compared what it sent with what asitis said. These are the differences I fixed. Interactive mode and Linux weren't part of it.

### Added
- `loads`, `why` and `budget` read `project_doc_fallback_filenames` and `project_doc_max_bytes` from the project's own `.codex/config.toml`. Codex uses them only once you trust the project, so the default is still what's counted and the difference is listed next to it. `loads --format json` has it as `alternatives`.
- A warning when one of those two values has the wrong type (Codex stops with an error on it), or when a fallback name has a folder in it (it never loads).

### Changed
- `length` and `codex-chain-over-budget` are notes when the project's `.codex/config.toml` raises Codex's limit far enough.
- Codex answers I tested say so, with the version, instead of citing the docs.

### Fixed
- `loads` lists an `agents.md` in lower case, which Codex reads on a Mac. It isn't counted, since on Linux the name has to be `AGENTS.md`. That includes an ordinary `docs/agents.md` when you start in `docs`. `why` already said it depends on the disk.
- Without a Git repository, Codex reads the start folder only. `loads` counted the AGENTS.md files above it too, and `why` said skills up there were listed.
- An AGENTS.md that links out of the project, or to a file such as `.rules`, was missing from `loads`. It's listed now as loaded by Codex, not opened and not counted.
- `why` says No for skills Codex skips: a SKILL.md that is itself a link, more than six folders down, not UTF-8, `metadata` that isn't a mapping, or frontmatter closed with `...`.
- An AGENTS.md whose first 32 KiB is blank no longer counts, and one asitis can't read is named instead of left out.
- `why` in the Claude Code plugin failed in a project that isn't a Git repository, because it looked for a `.git` above a folder it may not read.

Copilot CLI 1.0.129 was run against a scripted model (134 cases, 1,000 generated repos, headless, macOS). `load/copilot.ts` now follows those runs. 0.5.1 agreed on 74 cases and 572 repos, this build on 127 and 1,000. VS Code and the cloud agent weren't run.

### Added
- `load/copilot-fields.ts`: how Copilot CLI reads frontmatter (YAML when it parses, otherwise `applyTo`, `paths` and `excludeAgent` line by line) and matches patterns (`compileCopilot`, `copilotHit`). `countCopilot` in `load/match.ts` counts from the Git root, for one holder folder.
- `LoadStep.elsewhere` and `Verdict.other`: the answer from VS Code's and GitHub's docs on a step where it differs from Copilot CLI's. `why --format json` shows it as `surface` and `otherSurfaces`, `loads --format json` as `elsewhere`. Both are left out when there is one answer.
- A `listing` step for the table of path-scoped files Copilot CLI sends at launch. It's counted with the path inside the project, so two checkouts of one tree give the same number.
- `CANARY_RUNS` has an entry for Copilot CLI 1.0.129. `compileGlob` takes `exact` for case-sensitive matching.

### Changed
- Copilot steps the runs covered have basis `canary`. The plan's notes say which product and version, and that only the view tool loads later files.
- `missing-applyTo`, the slashless note of `path-rule-matches-nothing` (for `applyTo`) and `frontmatter-yaml` (for a `.instructions.md` whose `applyTo` Copilot CLI still reads, now a warning) have new messages. Fingerprints don't change.
- Copilot's launch total counts files with no `applyTo`, files whose only pattern is `**`, `**/*` or `*`, and the table. On 1,065 public repos it rose in 60 (median +146 tokens) and fell in none.

### Fixed
- No `applyTo`: launch, counted. `**`, `**/*`, `*`: launch. Slashless patterns: any depth. Case-sensitive. `./x`, a leading `/`, `!x`, `..`, `~` and `${` as Copilot CLI treats them.
- Sibling folders are on-read from a subfolder start. Rules and instructions of a folder between the Git root and the start folder are skipped. Nested patterns count from the Git root. No Git: start folder only.
- `folderOf` took `pkg/.claude/CLAUDE.md` for a file of `pkg/.claude` and dropped it.
- De-duplication compares bytes after imports are expanded, a BOM aside.
- `excludeAgent` accepts `coding-agent` and applies in `.claude/rules`. `applyTo` wins over `paths`; `paths` works in `.instructions.md`.
- Imports: 8 hops, 64 files and 524,288 bytes for one instruction file. What's left out is listed.
- Copilot's launch order when started in a subfolder: both `copilot-instructions.md` files first.

Not done: instruction files in folders the walk skips (`node_modules`, build output) load in Copilot CLI when the agent views a file next to them, and asitis doesn't list them. Skills, custom agents and `~/.copilot` aren't in the Copilot plan.

I ran Gemini CLI 0.74.1 (`gemini -p`, macOS) on about 180 small test projects and a few thousand random ones and compared what it sent with what asitis said. These are the differences I fixed. I didn't try interactive mode, Linux or Windows.

### Added
- `loads`, `why` and `budget` read `.gemini/settings.json` in the start folder. `context.fileName` adds names to GEMINI.md, which still loads; `memoryBoundaryMarkers`, `includeDirectories` and `importFormat` count too, and `why` says No for a skill in `skills.disabled`. Nothing else in the file is used or shown. A settings file in a folder above isn't used, and `loads` says so.
- A warning when that file stops Gemini CLI from starting: a trailing comma, a `fileName` that isn't text, or an `includeDirectories` folder that isn't there.
- `loads` lists `.gemini/system.md` (only used when `GEMINI_SYSTEM_MD` is set) and says when a subfolder's GEMINI.md can get lost: Gemini CLI puts it at the end of a file read and cuts that at about 64 KiB. One that's over the limit by itself gets a warning.

### Changed
- An import counts every time Gemini CLI sends it. With `@a.md` in two places, `a.md` is in the total twice, so a Gemini CLI total can go up with no file changed. Counting stops at 1,000 imports for one GEMINI.md, with a warning.
- Gemini CLI answers I tested say so, with the version, instead of citing the docs.

### Fixed
- A GEMINI.md that links to a file like `.rules`, or out of the project, was missing from `loads`, and `why` couldn't tell. Gemini CLI loads both. They're listed now, not opened and not counted.
- Imports in a GEMINI.md are found the way Gemini CLI finds them. It reads an `@path` in an HTML comment, frontmatter, a `~~~` fence, an unclosed fence and quotes. It doesn't read one that starts with a digit, `_` or `~`, has a space in it, or sits between two stray backticks, and `broken-import` now warns about those when the file exists.
- Those imports count from the folder of the GEMINI.md, also when it's a link to a file elsewhere, and stop at the Git repository it's in. `import-outside-root` no longer talks about Claude Code's approval dialog there.
- Without a Git repository, Gemini CLI reads the start folder's GEMINI.md only. `loads` counted the ones above it too.
- HTML comments in a file GEMINI.md imports are counted. Gemini CLI sends them.
- `loads` lists a `gemini.md` in lower case, not counted, since only a Mac or Windows disk takes it for GEMINI.md.
- `why` for Gemini CLI skills: Yes with broken YAML, an empty description or keys in capitals, No in a hidden folder. An agent in `.gemini/agents` depends on you acknowledging it.
- `budget --base` left out imports of files asitis doesn't open on the side it read from Git.

## [0.5.1] - 2026-12-31

### Changed
- `refs.ts`: `stale-path` looks at every mention of a missing path (`excuse`). It's a note only when each one has a reason: the document says to write it (`madeFiles`), an example column, a token row, "Published to" for a config file, and in skills, commands and agents a bare path above a code block, a Laravel config file or `cd <other repo>`. The finding stays on the first mention, so fingerprints are the ones 0.5.0 gave.
- `dead-command` reports "No `cmd` in ..." as a note. In skills, commands and agents, so are the text of a file to write and a `package.json` without scripts.
- `frontmatter-bom` and `import-outside-root` vary in severity by place and file type. `import-outside-root` has its own message for one `../` too many.
- `path-rule-matches-nothing` has a note for a slashless Cursor or Copilot glob that finds nothing in the root folder (`reportRootOnly` in `checks/nested.ts`).
- `missing-applyTo` has a new message. Same findings.

### Fixed
- `load/rule-imports.ts`: lint follows the imports of `.claude/rules` files, so an AGENTS.md that one brings in isn't called shadowed. `loads` and `budget` no longer warn that they ignore it.
- `expandImports` and `importTargets` go by the name in the import, as Claude Code 2.1.357 does. `.mdc`, `.mdx`, `.markdown` and anything off the `IMPORTED_TEXT` list, such as pictures and `.tpl`, don't load and aren't counted. `s.md`, a link to `x.mdc`, does load. `broken-import` warns about the first three. Copilot and Gemini CLI are counted as before.
- `load/unread.ts`: names the imported files asitis doesn't open and what that leaves unknown. `LoadPlan` gained `unread` and `refused`.
- `duplicate-across-files` skips dividers, bare paths, short nested items and a lead-in followed by a different import.
- The near-copy advice in `instruction-drift` says to copy what's missing first, then import, with the right relative path.

## [0.5.0] - 2026-12-30

### Added
- `asitis why <file>` and `load_plan`'s optional `file` input. `load/why.ts` maps a plan's steps and skipped entries to yes, later, not now, depends, no or unknown; `load/why-items.ts` covers skills, commands and subagents. A file with no plan entry is unknown unless there's a doc, source file or run behind a "no". `LoadPlan` gained `items` and `shadowedBy`, which no other output shows.
- `agent-name-duplicate` (warning): different files with one `name` under the same `.claude/agents` folder. Names are compared as written. Skips exact copies, nested folders and files with no name or description.
- `claude-permission-rule-dead`: a `*` before a trailing `:*` in a Bash rule, one leading slash before a system folder (`/etc`, `/Users`) the project doesn't have, in `deny` and `ask` only, and `$HOME` or `$CLAUDE_PROJECT_DIR` in a path rule. Allow rules get no ready-made replacement.

### Changed
- `asitis loads <file>` points to `asitis why <file>`.

### Fixed
- Claude Code `paths` have their own matcher, `load/claude-paths.ts`, checked against 208 patterns run in 2.1.357 (`test/data/claude-paths-2.1.357.json`). They're .gitignore lines counted from the folder that holds `.claude`, for files in the start folder or below; a skill's count from the start folder. `load/glob.ts` is for Cursor, Copilot and Kiro only, and a leading `./` there is now unknown instead of stripped.
- `load/copilot.ts` models the Copilot harness (VS Code's default, and Copilot CLI): the instruction files from the Git root to the start folder and below, imports, `.claude/rules` with `paths` or `applyTo`, `excludeAgent`. `load/index.ts` counts an AGENTS.md that CLAUDE.md imports twice there (github/copilot-cli issue 5762).
- `load/gemini.ts`: steps say "once you trust the folder" (on by default in 0.74.1), and `.gemini/GEMINI.md` is on-read. `why` answers for `.gemini/commands/**/*.toml`.
- `load/why-items.ts`: same-name skills for Gemini CLI and Copilot, Copilot's `.claude/commands` and agents, `.github/skills` for Codex inside VS Code, and a SKILL.md that starts with a byte order mark, which Codex skips.
- `compileGlob` and `countMatches` take `slashless: "root"` for Cursor and Copilot. Lint still counts `*.ts` at any depth.
- `load/why-fix-skill.ts`: a skill fix is a link, never a copy, and is withheld with a note when it can't be shown to be safe.
- `agents-md-shadowed` lost the words "; a symlink avoids that". Same findings, same fingerprints. Following the old words on two different files lost one file's text.
- Copilot steps for CLAUDE.md, GEMINI.md and `.claude/rules` have the basis `assumed`, and `budget` puts `(assumed)` in their notes. `why` names Cursor's docs for a glob without a slash, and gives a reason instead of a fix in submodules, vendored code, templates, examples and fixtures, and for moving a nested skill with scripts in it.
- False alarms in `missing-applyTo`, `duplicate-rule` and `path-rule-matches-nothing`. The cases are in `test/precision-1227.test.ts`, each next to the real problem that is still reported. The code skip is in `duplicate-rule` only: `contradiction` and the cross-file checks read those lines as before.
- More of them, picked by how many labelled repos each one hit: `stale-path`, `agents-md-shadowed`, `import-outside-root`, `mdc-outside-rules` and `missing-frontmatter`. Cases in `test/precision-1228.test.ts`. Most became notes rather than going away, so fingerprints and baselines hold. `demoteAppSkillNames` in `project.ts` handles the skill case next to the `name-format` one.
- `budget --base origin/<branch>` suggests `git fetch origin <branch>:refs/remotes/origin/<branch>` when the branch isn't in the clone. It used to suggest `git fetch origin origin/<branch>`. For a plain name it adds `then pass --base FETCH_HEAD`, since a single-branch clone still has no `main` after the fetch.
- `path-rule-matches-nothing` reports a Claude Code pattern that can't match anything (`./`, `..`, `//`) even beside one that works, and in a root skill's `paths`. It no longer says to delete the file. A pattern the runs don't settle gets no finding.
- Empty rules, imported files and AGENTS.md files are skipped entries in the Claude Code plan, and several comments on one line are stripped the way 2.1.357 does it.
- `claude-fields.ts` reads frontmatter the way 2.1.357 does, for Claude Code's own files only: `test/data/claude-frontmatter-2.1.357.json` has the runs. Other tools still get the strict parse. YAML the runs don't settle is `unknown` in `why`, which includes some values in files with CRLF line ends.
- Brace patterns had no limit on the text they make: 100 rules of 50 patterns could run node out of memory in every command and take the MCP server with it. Expansion is counted before it's done, a rule's list shares Claude Code's 1,000, and a run has its own cap on compiled lines and matching steps (`load/match.ts`). Empty alternatives (`src/{a,}.ts`) are kept.
- `why` suggests a rename only for a file at the top of the project or in `.claude`, with no frontmatter and nothing that names it. It used to tell people to rename `docs/agents.md`.
- `CLAUDE.md` as a link to a file that isn't markdown (`.rules`) loads, so `why` says yes for both.
- `FileIndex.unopened` and `hangsOn` in `load/files.ts`: an AGENTS.md that hangs on a linked CLAUDE.md, CLAUDE.local.md or `.claude/CLAUDE.md` asitis doesn't open is `depends` in `why`, a skipped entry in the plan and an `agents-md-shadowed` note in lint. A link out of the root gets the same words whether or not its target exists.
- `load_plan` with a `file` in a second allowed folder is an error. It used to answer for the first folder.
- The Claude Code load model follows eight things seen on 2.1.357 (the list at the top of `load/claude.ts`). `loads`, `budget`, the drift checks and `why` share it: `claudeFilesIn`, `countingRules` and `rulePatterns` in `load/files.ts`.

## [0.4.18] - 2026-12-27

### Added
- `loads --all`, `lint --notes`.

### Changed
- `format/text.ts`: errors, then warnings, then notes. `foldNotes` and `group` (`format/group.ts`) apply only when stdout is a terminal. `lint_steering` text groups repeats too.
- `lint` in a terminal ends with a line on what loads, and `loads` starts with a summary. `load_plan` words its "how sure" line differently: the loading rule was tested, not your project.

### Fixed
- The walk follows a second link to a folder it has already read, and keeps every path to it, on disk and in a git tree (`budget --base`). Links that leave the root are still refused.
- `scan-script.ts`: `sec-remote-exec` follows a pipe into `$(...)`, `<(...)`, `>(...)`, `=(...)` and backticks. Nothing in the security rules is reported less than in 0.4.17.
- False alarms in `claude-tool-name-unknown`, `duplicate-rule`, `duplicate-across-files` and `stale-path`. The cases are in `test/precision-1226.test.ts`, with the attempts to hide a real problem behind each one, and the false alarms left in on purpose.

### Tests
- CI fails when a version pinned in the docs or plugin configs isn't on npm (`.github/scripts/check-pins.mjs`).

## [0.4.17] - 2026-12-26

### Changed
- `format/text.ts`: `nothingLinted` gives the line for a walk that lints nothing (no steering files, all ignored by the config, or none readable). `json`, `sarif` and `--fix-preview` print it on stderr. `lint_steering` puts it first. `--badge` gives no badge for such a run.
- Bundled MCP SDK 1.32.3. Built with TypeScript 7.1.2.

### Fixed
- `skill-not-in-folder`: "Codex and VS Code only load", not "loads".
- `frontmatter-yaml`: Claude Code 2.1.357 retries a file that fails to parse with its unquoted values quoted, in subagents, commands and rules as well as skills, and for values with `[`, `*`, `@` or a backtick as well as `: `. Those files load, so the finding is a note there (still a warning in a skill). `.cursorrules` is no longer checked for frontmatter, which nothing reads.
- `fenceMask` finds a code fence four or more spaces in under a nested list item. Its example links were checked and its lines compared as rules.
- `broken-link`: `[If match]: You're ...` and `[scope]: [body]` are text, not link definitions; `[x]: <a b.md>` is read whole; a missing `*.local.md` or personal file is a note, as it already was for an import.
- `invisible-char`: one zero-width space before a fence shown inside another fence is a note. In scripts, a BOM alone in a string (`lstrip` of one) is not reported.
- `dead-command`: a skill collection's own `package.json` (`.agents/skills/package.json`) is not taken for the reader's project, and a block that says to use the command for your project is skipped.
- `duplicate-rule` and `duplicate-across-files`: a bold spec field (`**Parameters**: ...`) shared by two specs, a credit line in italics and a lone component tag are not repeated rules.
- `sec-remote-exec`: a `(?:curl|wget)` pattern and a `Bash(curl * | bash)` permission rule are not commands. `sec-script-instruction`: "never override system prompts" is not an instruction to do it. `sec-safety-off`: help text that lists every permission mode does not turn checks off.
- `stale-path`: `useXxx.ts` is a placeholder. A template's `name: { setup-skill-name }` is no longer reported as "[object Object]"; elsewhere a name that is not a string is `field-type`.
- `name-format`: `maybeAppSkill` picks skills with a valid `skill_id`, `skillId`, `skill-id`, `id` or `slug`, not directly in a `skills/` folder or under a dot folder, and with no `.claude-plugin`, `.codex-plugin`, `.cursor-plugin` or `.agents/plugins` above them. Their display titles are one grouped note.
- `dead-command`: skips `npm test -- specific-*` and `your-*`, `{{TOKEN}}` rows, "in the consumer repo:" and "format also accepted:" spans, and `npm test` on the line under an "if ... exist" comment. Any other command on the same line is still checked.
- `never-applied` and `path-rule-matches-nothing`: a note when a loaded rule (or AGENTS.md, CLAUDE.md) says to load rules and names this one. For `path-rule-matches-nothing` the globs must name only the rule file itself. A source that never loads, only lists, or claims automatic or always-on loading doesn't count. `never-applied` is also a note when the rule opens by saying it's invoked when the user asks. Patterns that all point into ignored folders are a note; one that doesn't keeps the warning.
- `sec-remote-exec`: a warning for a whole command that matches a documented vendor installer exactly (`VENDOR_INSTALLERS` in `scan-script.ts`). In prose nothing else on the line may run fetched code, because findings are kept once per line. A literal `curl ... | bash` is skipped, and the rest of the line is still read.
- `sec-permission-allow`: `git push origin *` has its own message.
- `local-agent-file-not-ignored`: the message for `.claude.json` says to check the file, since AsItIs never opens it. It claimed the file gives sign-in access.

### Tests
- The `yaml-broken` fixture and two older tests used `description: [unclosed`, which Claude Code reads. They use an unclosed quote now.

## [0.4.16] - 2026-12-23

### Added
- `src/checks/mcp-config.ts` and `src/rules/mcp-config.meta.ts`: `mcp-root-key`, `mcp-server-invalid`, `mcp-variable-literal` and `mcp-config-unread`, all with include `config`. What each tool does with a bad entry was tried on 23 Dec with Claude Code 2.1.357, Copilot CLI 1.0.129, Gemini CLI 0.74.1 and Cursor's CLI 2026.12.15. VS Code and Visual Studio come from their docs. `${input:id}` in a `.mcp.json` that declares `inputs`, or sits next to a Visual Studio solution, is a note. `.github/mcp.json` is read by the config audit.
- `src/checks/plugin-manifest.ts` and `src/rules/plugin-manifest.meta.ts`: `plugin-source-missing`, `plugin-path-missing`, `plugin-component-misplaced`, `plugin-loads-nothing`, `plugin-skill-too-deep`, `plugin-script-path`, `plugin-script-missing` and `plugin-name-mismatch`, with include `config`. New read class `plugin-files`, so `agent-config` still refuses a nested `.mcp.json`. Scripts are never opened. The Codex and Cursor parts come from docs and source, not from running the apps.
- `src/checks/skill-fields.ts`, `src/skill-fields.ts` and `src/rules/skill-fields.meta.ts`: `skill-field-ignored`, on by default. New read class `codex-skill`: only files named `agents/openai.yaml`, up to 64 KB, only to see whether `allow_implicit_invocation` is set.

### Fixed
- `src/memory-index.ts` works out how much of MEMORY.md loads: 200 lines, then whole lines up to 25,000 UTF-16 units. The `length` rule, `context_budget` and `load_plan` all use it. It cut 43 public MEMORY.md files at the same line as Claude Code 2.1.357.
- `action/budget-diff.mjs` asks the bundled CLI which commit is checked out at `root`, and no longer reads `.git` itself.

### Changed
- codeql-action 4.39.6, hono 4.13.28 (lockfile only, not in the bundles) and @types/node 26.6.12.

- Corpus (71 repos, 0.4.15 vs 0.4.16, `asitis lint --root` on each): 1,197 to 1,201 findings, 1,212 to 1,216 with `--include config`. The four new ones are `skill-field-ignored` in biome, react-router (2) and next.js.

### Tests
- The REVIEW.md timing test compares sizes 16 times apart instead of 4. It failed now and then on a busy machine, and a quadratic scan now fails it in seconds.

## [0.4.15] - 2026-12-23

### Added
- `asitis budget --base <ref> [--head <ref>]` (`src/budget-diff.ts`, `src/cli/budget-diff.ts`), with `--format text|json|md`. `src/git/repo.ts` reads refs, loose objects and packs straight from `.git`, and `TreeSandbox` (`src/git/tree-sandbox.ts`) puts a commit's tree through the same load model as the working tree. Sizes are capped before anything is inflated, and every read has to `realpath` inside the git folder. CLI only: the MCP server doesn't touch `.git`. The CLI bundle imports `node:zlib` for this.
- `--if-contains <sha>`: compares only when HEAD, or `--head`, is that commit or descends from it (`GitRepo.contains`); otherwise it prints one line, or `"compared": false` in JSON, and exits 0. `action/budget-diff.mjs` passes the pull request's head commit on every event but `pull_request`.
- A clone that is both shallow and partial (`--filter`) gets the partial-clone message. `fetch-depth: 0` wouldn't bring its files.

### Fixed
- `skill-file-missing` (`src/checks/skill-files.ts`): a missing script run is skipped when the same shell block above it, or the three lines before that, have a copy word and two of these hold: the line names the file, it names the run's folder or the project as the target, the skill ships a file with that name at another path.

- Corpus (71 repos, 0.4.14 vs 0.4.15, `asitis lint --root` on each): 1,198 to 1,197 findings, 1,213 to 1,212 with `--include config`. The one gone is `skill-file-missing` on github/awesome-copilot's `rbac-preflight.md` line 54.

### Tests
- A submodule inside a linked worktree gets its own message, and an ordinary bug while reading git data still says "internal error" and not "run git fsck".

## [0.4.14] - 2026-12-23

### Added
- `src/checks/claude-config.ts` and `src/rules/claude-config.meta.ts`: `claude-tool-name-unknown`, `claude-hook-shape`, `hook-script-missing`, `hook-script-not-executable`, `claude-settings-key-ignored`, `claude-permission-rule-dead` and `agent-skill-missing`, and `hook-event-unknown` moved from reserved to active (`spec.meta.ts`). Tool names, hook events and settings keys live in one dated list, `src/claude/names.ts` (Claude Code 2.1.355, docs and the SchemaStore settings schema read 23 Dec). Frontmatter checks run by default. Settings checks need `include: ["config"]`; `policy/agent-config.ts` now also allows `.claude/settings.json` in subfolders and `hooks/hooks.json` (only a Claude plugin's are used), and the hook script checks only stat the script.
- `src/checks/unloaded.ts` and `src/rules/unloaded.meta.ts`: `skill-not-in-folder`, `mdc-outside-rules`, `instructions-suffix-missing`, `prompt-suffix-missing` and `steering-file-case`, plus `skill-filename-case`, `plugin-claude-md-ignored`, `cursor-legacy-deprecated`, `prompt-mode-deprecated` (note), `chatmode-renamed` (note) and `empty-instructions` moved from reserved to active. Path rules use the walk's file names; the only reads are candidate files when following links from loaded files (three hops at most) and the first 4 KB of a `.github/prompts` candidate.
- `src/checks/skill-files.ts` and `src/rules/skill-files.meta.ts`: `skill-file-missing`. `checkLinks` in `src/lint.ts` hands a missing SKILL.md link into the skill's own files to it (`skillLinkTarget`) and reports each path once; `reportedLinks` keeps the project check from repeating those. Script runs are read from shell blocks and code spans.
- `src/checks/review-md.ts` and `src/rules/review-md.meta.ts`: `review-md-links`, `review-md-include`, `review-md-size`, `review-md-skipped-dir`, `review-md-not-root` and `kiro-steering-size`. New kind `review-md` in `src/kinds.ts` (a REVIEW.md in a folder Code Review skips stays plain markdown), and a `/code-review` step in the Claude load plan (`src/load/claude.ts`).
- `custom-agent-github-ignored` moved from reserved to active, as a note (`src/lint.ts`).
- Copilot CLI: `.copilot/skills/` is a skill folder (`SPEC_SKILL_DIR` in `src/lint.ts`, `SKILL_HOLDERS` in `src/checks/unloaded.ts`), and `.copilot/mcp-config.json` is read by the config audit and by `sends`.

### Changed
- Messages: `frontmatter-too-large` on a skill, command or subagent says Claude Code 2.1.340 and later doesn't load it; the MEMORY.md `length` warnings say Claude Code 2.1.354 warns too; `agents-md-shadowed` for a root AGENTS.md says Copilot CLI loads it twice through `@AGENTS.md` (github/copilot-cli issue 5762).

### Fixed
- `loadContext` (`src/load/context.ts`): a file the walk found but couldn't read is listed with its project-relative path. A file over `--max-file-mb` showed its absolute path in the "Not read:" line of `asitis budget` and `context_budget`, text and structured. Tests for both in `load-surfaces.test.ts`.
- `precision-0412.test.ts` used a random key, which failed when it happened to contain `xxxx`, `your` or `fake` (`placeholderKey`). It's fixed text now.
- Corpus (71 repos, 0.4.13 vs 0.4.14, `asitis lint --root` on each): no 0.4.13 finding changed; 4 new warnings and 39 new notes. Top-1,000 kept files: 7,589 `broken-link` findings move to `skill-file-missing` on the same files, 50 that the 50-per-file cap hid before now show, and nothing else changed except new-rule findings and the reworded messages above.

## [0.4.13] - 2026-12-23

### Fixed
- `importTarget` (`src/scan.ts`): for Claude Code, one trailing `.`, `,`, `;`, `:` or `)` is not part of the import path, so `@x.md:` loads `x.md`. Canary files in Claude Code 2.1.355 (23 Dec 2026, two runs each, InstructionsLoaded hook and the model's answer agree); Claude Code's changelog dates the change to 2.1.339. `(@x.md)` still loads nothing, and its message names the version checked. Gemini CLI is unchanged. Tests in `fixes-0.3.1` and `load-surfaces` that used `@guide.md:` as an import that loads nothing now use `(@guide.md)`.
- `forEachRule` (`src/lint.ts`): lines of a JSDoc block outside a fence (`/**`, then lines starting with `*`, up to the `*/`) are skipped, so they're not rules for `duplicate-rule`, `contradiction` or the drift checks.
- `duplicate-rule`: `fieldRuns` groups list items written `key: value` into runs (two or more items of one list, ending where a key comes back). A copy in a different run is skipped unless the two runs have the same text. Each run's text is hashed once, so this stays linear.
- `agents-md-shadowed` (`src/checks/drift.ts`): not reported for an AGENTS.md beside its CLAUDE.md that only points to it (at most 3 lines besides headings, one naming CLAUDE.md, no list items), or when `lineContainment` puts 80% or more of its lines in CLAUDE.md.
- `anchorsOf`: a heading ending in ` [id]` (Elastic docs-builder) adds `id` and the slug of the text before it. A tag inside a code span in a heading is kept for one more slug (GitHub's); the slug without it stays.
- `broken-link`: missing targets are notes in a project template (`inProjectTemplate` in `src/places.ts`: a folder named `templates`, `*-template-*`, `*_templates`, `scaffold`, `boilerplate` or `starter`, not right under skills, commands or agents), for any kind but skills and plain markdown, and for placeholder targets (`related-x-1`, `your-x`, `path/to`, `placeholder`).
- `invisible-char`: `InvisibleKeep.translated` marks a lone ZWSP, ZWNJ or ZWJ touching a character of a script other than Latin, Greek, Cyrillic or CJK, in a document with 200 or more letters of such scripts making up at least a third of its letters. A line where every character is like that is a note. `demoteCodeExamples` (`src/project.ts`) makes `invisible-char` a note in a security skill's SKILL.md when every invisible character on the line is in a fence or code span.
- `broken-import`: `@scope/name/subpath` with no extension is treated as an npm name when the first folder doesn't exist.
- `unknown-key`: `demoteOtherPluginKeys` (`src/project.ts`) turns the near-miss warning into a note under `plugins/<name>/skills/` when the plugin folder has no `.claude-plugin`, `.codex-plugin` or `.cursor-plugin` manifest and the root has no marketplace. One probe per plugin folder.
- `frontmatter-value-cut` (`src/frontmatter.ts`): not reported when two spaces or a tab come before the `#`, or the comment starts in capitals or with NOTE, TODO, FIXME, XXX or HACK.
- Rule pages: `broken-link` and `invisible-char` say when they're notes.
- Corpus: 662 to 654 errors and warnings, the 8 gone all `@x.md:` imports; 91.9% to 93.0% with those relabelled for Claude Code 2.1.339 and later. Evalset 100%. Top-1,000 kept files: 27,367 to 27,157, none added.

## [0.4.12] - 2026-12-22

### Changed
- `sends` evasion check (`src/sends/scan.ts`): off unless `all` is passed (`scanFolder(..., { all })`, `asitis sends --all`, the MCP tool's `all: true`), and info when on. 13 of 13 hits read on public repos on 22 Dec were wrong; the 50-repo check had none.
- `sends` folder walk skips test and fixture folders (`tests?`, `__tests__`, `fixtures?`, `__fixtures__`, `test[_-]fixtures`, `testdata`, `test[_-]data`) unless the folder sits directly in a skills, commands, agents, rules, prompts, steering or instructions folder. Hook scripts are still opened by path.
- Example demotion (`src/project.ts`, `demoteExamples`): security-category errors and warnings become notes, with the reason in front of the message, for files under a test folder (`inTestFolder` in `src/places.ts`, which leaves `skills/test/` alone) and for markdown pages inside a skill folder whose SKILL.md name or description matches security review, audit, scan or testing, pentest, red team, bug bounty, CTF, threat hunt, prompt injection, skill scanner or secops. SKILL.md itself and scripts keep their severity. Runs before `.asitisrc.json` and the baseline are applied.

### Fixed
- `sends` (`src/sends/net.ts`):
  - Comment lines between a call's arguments are dropped before the arguments are read; a `urllib.request.Request(url, # comment ..., headers=...)` was a send with a positional body.
  - A curl send's host is the first URL word that isn't a flag value. A loopback target drops the finding; a `$VAR` target with no URL after it is a run-time host. Hosts in `-d` bodies and `-H` headers no longer stand in for the target.
  - `KEY="x"; URL="https://..."`: the first value ends at its closing quote, and later `NAME=url` pairs on the line are tracked.
- `sec-skill-network` and `sec-secret-egress` sinks (`src/scan-script.ts`): `nc`, `ncat` and `netcat` need no word character, hyphen or backslash before them (`jq -nc`). Hosts listed by `sec-skill-network` skip comment lines.
- `sec-secret-egress` in scripts: sources on regex lines or in a list of three or more quoted strings with no read in it are ignored, sinks on regex and import lines are ignored, and a strong source pairs with the nearest sink within 40 lines (before: any two in the file).
- `hidden-instruction` (`src/scan.ts`): a comment that starts with a generator banner (Generated by/from/with, Auto-generated, This file is generated, DO NOT EDIT, @generated) and only matched "asks to run a command" or an address-only pattern is a plain hidden comment.
- `secret-in-steering` (`src/lint.ts`): a key with a VULNERABLE, INSECURE, BAD, WRONG, UNSAFE or ANTI-PATTERN comment label on its line or the two above is a note; three ascending runs of three (`abc123def`) mark a typed placeholder.
- `unclosed-comment`: `scanComments` takes the frontmatter's closing line; an opener inside frontmatter that doesn't close before it is skipped.
- `broken-import`: a missing target named `*.local.md`, `*.private.md` or with a `personal` part, or covered by a `.gitignore` (`gitignored()` in `src/refs.ts`), is a note, directly and one or more hops down. Lookups are cached per sandbox and skipped for paths over 16 folders deep or 400 characters (the 10 MB long-import case).
- `contradiction`: a rule written as a "Do:" or "Don't:" label is not given a polarity.
- `missing-applyTo`: only for files under a folder named `instructions`.
- `agents-md-shadowed` and the other drift checks: a root file is not treated as inside a skill because of a root SKILL.md.
- `sec-script-invisible`: U+FEFF right after `^` and before `?` or `*` is a regex matching a BOM.
- `sec-permission-allow` (`src/checks/agent-config.ts`): `gh api <path>*` rules name the path and say whether the owner is a wildcard.
- Corpus: errors and warnings 666 to 662, precision 92.6% to 93.1%, no true positive lost, no new false positive or noise (2 n8n contradictions, a fixture skill's allowed-tools and a docs page's missing-applyTo are gone). Evalset 100%. Sends 50-repo check: 476 medium and high findings (was 477; the one gone is a doc under a skill's `tests/` folder repeating a send the skill's script and SKILL.md already report), 0 wrong, labelled recall unchanged (351 of 356 found, 343 at medium or above).

## [0.4.11] - 2026-12-22

### Added
- `asitis sends [dir]` (`src/cli/asitis.ts`, `src/sends/`) and the `sends` MCP tool (`src/server.ts`), ported from the sendsto prototype. Same scanner, same findings: on the 50-repo check (22 December 2026) the port gives the prototype's output finding for finding, 477 at medium and high (233 high), 351 of 356 in-scope labels found.
  - Every read goes through the sandbox with a new read class, `sends` (`src/policy/sends.ts`): markdown, scripts and agent config files by name, 512 KB at most, inside the root. `.claude.json` is read only with the `home` grant, which only `asitis sends --home` passes. The MCP tool scans the primary root only, lists at most 25 hosts per section and cuts its text at 24,000 characters; `--structured` adds the JSON with at most 300 findings.
  - `--home` takes the home folder from `HOME` or `USERPROFILE`; the bundle's imports are unchanged.
  - Vendor switches cite the pages they rest on, re-read 22 December 2026 (`src/sends/vendors.ts`). Codex's config pages moved to learn.chatgpt.com, and `ANTHROPIC_BEDROCK_MANTLE_BASE_URL` counts as a gateway variable.
  - Linear on adversarial input: lines are cut at 8,000 characters, type annotations in assignments are one bounded class (nested space quantifiers were cubic on a long line), variable lookups use a map instead of one regex per variable, and at most 100 downloads and Request objects are tracked per file.
- The server has eight tools.

### Fixed
- From the CLI run on 30 popular repos outside the corpus (92 errors and warnings: 55 real, 17 wrong, 12 noise, 8 unsure). After these fixes: 55 real, 2 wrong, 1 noise.
  - `stale-path` (`src/refs.ts`): a path segment with foo, baz or qux as one word part (`noFooBar.ts`, `foo-service.ts`) is a placeholder; "bar" alone isn't, since `progress-bar.tsx` is real. "(e.g.,", "for example", "such as" or "would be" at the end of the wrapped line before a path counts like the same words on its own line. A name the file introduces as its running example ("implementing a new `commit3` command", "We'll implement `scale(x, factor)`") marks files named after it (`commit3.rs`, `test_scale.py`) as files to create.
  - `duplicate-rule` (`src/lint.ts`): HTML tags inside code spans are kept when lines are compared, so `` `<Html>` - SSR shell wrapper `` and `` `<Body>` - ... `` differ. A list item that is only code spans, in a different list of the same section, isn't a duplicate (two models' lists of layers). A block copied under a repeated heading still is.
  - `broken-link` (`src/lint.ts`): files under `fixture`, `fixtures`, `__fixtures__`, `test-fixtures` or `testdata` folders aren't checked for links; a `tests/AGENTS.md` still is. A missing target that exists from a folder between the file and the root, or matches exactly one file there once an extension is added, is a note naming that folder instead of a warning.
  - `missing-frontmatter` for subagents: `README.md` in an agents folder is skipped, and the message says Claude Code treats a file without frontmatter as documentation (sub-agents docs, read 22 December 2026).
- `sec-safety-off` (`src/scan-script.ts`), from the 0.4.10 corpus labels (7 wrong, 3 noise of 16):
  - Not reported when the line names two or more other modes in code spans or between pipes, when "check/look/scan ... for" comes right before the flag, when it's given as an example of a misconfiguration or dangerous setting (also in a table row's label column), or when the line before ends in a negation that runs into it ("Do not use plan mode or" / "`--dangerously-skip-permissions`.").
  - In scripts, a mode compared with `===`, `==`, `!==` or `case` isn't reported.
  - In reference pages of a skill (not only docs pages), a hit in a code span or table row on a line that doesn't start with run, use, set and similar is a note. Code blocks there still warn.
- Skill folder scan (`src/checks/skills.ts`): hits in a test file (`.test.*`, `.spec.*`, `_test.*`, `test_*.py`, or under a test folder of the skill) are notes unless SKILL.md names the file. `sec-safety-off` keeps its severity there, since it's reported once per skill and a note would only pass the finding to the next file.
- `agents-md-shadowed` (`src/checks/drift.ts`) for a nested AGENTS.md under a CLAUDE.md in a folder above, with no CLAUDE.md beside it: the message says Claude Code never loads it, that an `@AGENTS.md` import in the CLAUDE.md above loads only the file it names, and that reading a file in that folder doesn't load it either, citing the canary (22 Dec 2026, Claude Code 2.1.355, 6 of 6 runs) and the "When Claude Code reads AGENTS.md" docs section. The fix it gives is a CLAUDE.md next to it with `@AGENTS.md`, or that CLAUDE.md as a symlink to AGENTS.md; both loaded the nested file on read in 3 of 3 runs each. The `/config` suggestion is gone from the nested message (not tested for that case). Same-folder findings are unchanged.
- Corpus: errors and warnings 674 to 666, precision 91.0% to 92.6%, no true positive lost (18 nested AGENTS.md findings once marked unsure are now confirmed real by a Claude Code test). One new finding (a `claude -p --permission-mode bypassPermissions` recipe in lobehub that a dropped list item used to hide) is a true positive. Evalset still 100%.

### Changed
- Vendor docs re-read on 22 December 2026 (docs.grok.com, code.claude.com, VS Code, GitHub and Devin docs); every changed rule cites the page and the date.
- Grok Build (Cursor was renamed on 30 November 2026):
  - New load model `grok-tui` (`src/load/grok.ts`) for the Terminal UI: AGENTS.md, Agents.md, AGENT.md, CLAUDE.md, Claude.md and CLAUDE.local.md in every folder from the Git root down to the start folder (CLAUDE.local.md listed, not counted, since Grok skips gitignored files); plain `.md` directly in `.grok/rules`, `.claude/rules` and `.cursor/rules` at launch with frontmatter stripped (so a `.claude/rules` file with `paths` loads every session there); `.mdc` directly in `.cursor/rules` by alwaysApply (full), globs or description (a pointer), manual ones not loaded; subfolders of those rule folders not searched. Default in `asitis loads`, `load_plan` and `context_budget` only for projects with `.cursor/rules`, `.cursorrules` or `.grok` files.
  - `cursor` model (the Agents Window): a root CLAUDE.md is counted at launch and a nested one listed like a nested AGENTS.md ("always applied to every conversation", rules help page). A `.md` in `.cursor/rules` is listed as not read. Nested always-apply rules are now `assumed`: the Cursor CLI changelog entry behind them is gone.
  - New kind `grok-rule` for `.md` directly in `.cursor/rules` or `.grok/rules`. `cursor-rule-md-ignored` is active, a warning (was a planned error), and names both surfaces and any stripped `globs`, `alwaysApply` or `description`. `never-applied` says the Terminal UI never loads a manual rule.
  - Config scan (`--include config`): `.grok/config.toml` `[permission]` rule patterns are checked by `secret-in-permission-rule`; `.cursor/cli.json` is no longer read (no page in docs.grok.com/llms.txt mentions it).
- Copilot (`src/load/copilot.ts`): modelled on VS Code's Copilot harness, the default. AGENTS.md from the root to the start folder is counted at launch with no setting; nested AGENTS.md loads when the agent works there. CLAUDE.md, `.claude/CLAUDE.md` and CLAUDE.local.md are listed as Local harness only (chat.useClaudeMdFile, deprecated, removed February 2027).
- Devin (formerly Windsurf): `.devin/rules/*.md`, `.devin/global_rules.md` and `.windsurf/global_rules.md` are `windsurf-rule` files; only `.devin/global_rules.md` counts when both global files exist. The 12,000-character length warning applies to legacy `.windsurf` files only, since the Devin pages give no limit. `agents-md-unread-variant` says Devin loads AGENTS.local.md as an always-on rule.
- Claude Code: `autoCompactWindow` is a known subagent key (2.1.296+). `missing-description` on a subagent with a name says Claude Code skips the file; `missing-name` says a file without one is treated as documentation. `find_steering_files` lists Claude Code for a root AGENTS.md "when no CLAUDE.md or CLAUDE.local.md is in the start folder or above it" (2.1.277+) and for nested AGENTS.md; CLAUDE.md also lists Grok Build and Devin.
- Rule texts: `rule-paths-bracket` (escape a literal `[` inside single quotes, and only that pattern stops matching), `copilot-review-length` (GitHub advises about 1,000 lines; it doesn't say only part is read), `agent-enum` (`manual`), `agent-model` (`fable`), `windsurf-trigger` (`agent`).
- Doc URLs shipped in output now point at the final pages: docs.grok.com for Cursor rules, the Grok Build changelog, the moved GitHub, VS Code skills, Antigravity and Devin pages, and Claude Code's plugins/components and plugins/manifest-reference. The README's Add to Cursor link uses cursor.com/install-mcp.

## [0.4.10] - 2026-12-14

### Fixed
- `dead-command` (`src/refs.ts`), from the corpus labels for 0.4.9, where all 9 findings were false positives:
  - Make targets are now looked up like scripts: the nearest Makefile first, then every `Makefile`, `makefile` or `GNUmakefile` up to three folders below the root (same walk and 400-folder cap as `package.json`). A nested Makefile with `include` lines or `$(VAR)` targets still adds the targets it spells out. 7 of the 9 were `make lint` and `make test` in a file that says "Run from `backend/`" in prose.
  - A trailing `...` or `…` is dropped from the script or target name, so `pnpm test:e2e...` is `test:e2e`.
  - In prose, once a code span contains `cd` or `pushd`, later spans on that line aren't checked ("`cd .. && pnpm install` and run `bun run build:share`"). A `cd` inside a fence already did this.
- `sec-remote-exec` (`src/scan-script.ts`): download-then-run no longer fires when the downloaded file is an argument to an interpreter that reads its program from stdin (`python3 - "$TMPFILE" <<'PY'`). `python3 "$TMPFILE"` and `bash - "$TMPFILE"` still do.
- Corpus after these: errors and warnings 684 to 674, precision 89.7% to 91.0%, no true positive lost. The 15 `sec-remote-exec` findings labelled noise (vendor install one-liners such as rustup's) are unchanged: nothing on the line tells them apart from the one real finding.

## [0.4.9] - 2026-12-08

### Added
- Kiro steering files. Markdown under `.kiro/steering/` (subfolders too) is now linted as a steering file, with the checks every steering file gets (hidden text, invisible characters, secrets, stale paths, dead commands).
- Frontmatter checks for those files, using existing rules: an `inclusion` value other than always, fileMatch, manual or auto (`field-type`), `inclusion: fileMatch` with no `fileMatchPattern` (`never-applied`), `inclusion: auto` without `name` or `description` (`missing-name`, `missing-description`), a misspelt key such as `fileMatchPatterns` when `fileMatchPattern` itself is not there (`unknown-key`), and a `fileMatchPattern` that names a folder with no files (`path-rule-matches-nothing`, a note for Kiro). The two auto checks are warnings, not errors.
- `#[[file:path]]`, `#[[file:path:12-28]]` and `#[[folder:path]]` references in Kiro steering files are checked from the workspace root. A missing target is `broken-import`; one that leaves the project is `import-outside-root`.
- `asitis loads --tool kiro` and `load_plan` with `tool: kiro`: always files and the root AGENTS.md at launch, fileMatch files with their patterns and how many files match now, manual and auto files under "only when picked". With no `--tool`, Kiro is shown only when the project has `.kiro/steering/`, and the same goes for `asitis budget` and `context_budget`, so output for other projects is unchanged.
- All Kiro behaviour here comes from https://kiro.dev/docs/steering/ (page dated 21 October 2026, read 2 December 2026). None of it has been confirmed with a canary run yet. Two things the docs leave open are marked (assumed) and kept out of the totals: whether an AGENTS.md in a subfolder loads at launch, and what Kiro does with an `inclusion` value it does not know.
- Files that `#[[file:]]` pulls in are not added to the token estimate.

### Fixed
- I hand-checked 217 findings on 16 small personal repos. Most of the noise came from a few rules, now quieter:
  - `stale-path` (1 of 6 real): `.gitignore` is read in every run now, not only with `--include config`, so a gitignored local file isn't reported. "e.g." and "If `a/b.config.ts` exists" are recognised (a trailing `\b` and the dots in a file name broke both). Text between generator markers (`<!-- X START -->` / `<!-- X END -->`) is skipped, and so is a missing folder whose parent holds three entries or fewer, since git keeps no empty folders.
  - `duplicate-rule` (4 of 12 real): lines ending in a colon are lead-ins at any length, and sibling sections that are alternatives (both named as cases, laid out with the same subsections, or the same step at the same position under two labels) aren't compared. A short non-instruction needs five words to be reported as a note.
  - `unknown-key`: a key already in the frontmatter is never suggested ("did you mean model?" next to `model:`), OpenCode agent fields are reported as OpenCode's, and a note that fits many files (`version:` in 18 SKILL.md files) is listed once with a count.
  - `sec-skill-network`: `nc` inside `'a\nb\nc'` is no longer netcat, and a SKILL.md at the repo root doesn't pull the repo's `tests/` into the skill scan.
  - `skill-description-vague`: "Lorem ipsum" named as something to detect isn't placeholder text.
  - `sec-safety-off`: a code block, or a flag in backticks that isn't an instruction, in a skill's docs pages is a note.
- `lint_steering` on 10 MB of `# h` lines took about 770 ms locally and 3.0 to 3.2 s on the macos-latest runner, over the 3 s budget in `dos.test.ts`. `forEachRule` now reads each distinct heading's text once and builds the section path only when a rule needs it, and `checkStalePaths` returns early when a file has no backtick and builds its block map on first use. About 290 ms now; findings on the 71-repo corpus are unchanged by this.

### Changed
- `frontmatter-yaml`: a SKILL.md whose only YAML problem is an unquoted `: ` in a value is a warning, not an error. Claude Code 2.1.334 retries the parse with the value quoted and loads the full description (checked headless on 2 December 2026); stricter readers may not.
- Dev dependencies: vitest 5.1.2, `@types/node` 26.6.11 and cross-spawn 7.1.2 (lockfile only). Nothing in the published bundles comes from them.

## [0.4.8] - 2026-11-24

### Fixed
- `@import` in an HTML block (`scan.ts` `htmlBlockMask`, used by `importsOf` for Claude Code only). Claude Code 2.1.328 does not expand an `@path` on a line inside a CommonMark HTML block, so in `<role>` / `@./a.md` (no blank line between) a.md never loads (anthropics/claude-code#110857). `loads`, `budget` and the import checks now leave those imports out, and `broken-import` warns on one whose file exists, naming the tag line. I checked 14 layouts against Claude Code with a canary file (tag line, closing tag, attributes, `<div>` after paragraph text, a comment, `<details>` plus a blank line, and others); the tests mirror each result. Consecutive `@import` lines (anthropics/claude-code#111064) loaded fine in a project CLAUDE.md on macOS with LF and CRLF, so nothing changed for them. GEMINI.md imports are unchanged.
- `stale-path` (`refs.ts`) is much quieter. I labelled all 114 findings 0.4.7 gives on the 71-repo corpus by hand: 17 were real moved or deleted files, 94 were not. 0.4.8 keeps all 17 and reports 1 of the 94 (`compare.mjs`: 15.5% to 94.4% precision for the rule). New skips: dot folders at any depth (`bench/.results/`), placeholders such as `YYYY-MM-DD-topic.mdx`, `thread-N.md` and `ComponentName/`, per-developer files (`conf/custom.ini`, `settings.local.json`, `credentials.json`, `skills/custom/`), run-output folders (now also `screenshots/`) whether or not `.gitignore` was read, lines that say a path may be absent ("if it exists", "is gone"), lines after a "For example:" or "例如：" lead-in, subsections of an Example heading (Chinese headings too), sections that load their files from another repository or from a package under `node_modules/`, gh-aw's `.github/aw/` prompts, `.github/copilot-instructions.md`, and `*.instructions.md` files outside `.github/` (Copilot does not load them; they are collection files). `dead-command` is unchanged.
- A project reached through a symlinked folder. `paths.ts` `logicalCwd`: the CLI's current folder and the server's default root use `$PWD` when it names the same folder as `process.cwd()` (which is always the real path), so absolute paths built from `$PWD` by a shell, editor or hook are inside the root. `Sandbox.throughLinks`: a path the CLI is given (`lint <file>`, `loads <dir>`) that is outside the root as written but whose real path is inside it is accepted, so `--root` as the real folder and a file through the link (or the other way round) work. A link that leads out of the root is still refused.

### Changed
- `package.json` `homepage` is `https://asitis.app` (was `/claude-code`). The site home leads with the linter since 19 Nov, and npm showed the plugin page as the package's homepage. `repository` and `bugs` were already right for both packages; a test now pins all three for `@asitis/mcp` and `asitis`.
- Bundled `@modelcontextprotocol/sdk` 1.32.2 (was 1.32.1): `Transport` optional properties are typed `| undefined`, and registering a tool after `connect()` works when the capability was declared. The server registers everything before it connects, so nothing changes for it. Dev dependencies: `@types/node` 26.6.6, `vitest` 5.1.0. This replaces Dependabot PR #51, which bumped the pin without rebuilding the vendored bundles.

## [0.4.7] - 2026-11-19

No changes to the server or CLI. Version bump to match the Claude Code plugin, whose launcher now passes the project folder itself (see [`plugins/asitis/CHANGELOG.md`](../../plugins/asitis/CHANGELOG.md)).

## [0.4.6] - 2026-11-18

### Fixed
- `scan.ts` `InvisibleKeep`: keeps U+200B between two letters of a script written without spaces (`NO_SPACES`: Khmer, Thai, Lao, Myanmar, Tibetan, Tai Tham, New Tai Lue, Balinese, Javanese); keeps ZWJ and ZWNJ after a letter of a complex script when no letter follows (word end); keeps LRM, RLM and ALM on a line with no right-to-left text when the document has at least 200 right-to-left letters (`RTL_DOC_MIN`, counted once per document). All three need the character to stand alone (`alone`: neither neighbour is invisible), so runs are still reported. `fixes/invisible.ts` uses the same class, so the fixer keeps them too.
- `scan.ts` English covert pattern: `COVERT` words need a `COVERT_ACT` verb within 60 characters in the same sentence, before or after, like `covert()` in `lang/hidden-phrases.ts`.

## [0.4.5] - 2026-11-17

### Added
- `unlinted-steering-target` (security, error; `src/discover.ts`, `src/project.ts`, `src/lint.ts`): the walk and named targets report a steering file name that is a symlink to a file outside the roots or to one `policyRefusal` refuses, instead of skipping it or failing the read. Import chains report an `@import` of a text file the policy refuses (by `IMPORTED_TEXT`) as a warning. The target is never opened. A repo config can't hide it without trust, as with every security rule.

### Changed
- `lintProject` (`repoConfig`): when neither `trustRepoConfig` nor `configPath` is set, a `UserError` from loading `.asitisrc.json` is turned into a note and the lint runs with no config. The CLI passes `trustRepoConfig`, so it still exits 2.
- `suggest_fixes` text: the diff fence is one backtick longer than the longest run in the diff, and unsafe code points (`unsafeCodePoint`) are escaped except LF, CRLF and tab. When anything was escaped the text says to use `asitis lint --fix-preview` for `git apply`. `structuredContent.diff` stays raw.

### Fixed
- On Windows with Node 22.13 to 22.16, every file read was refused with "changed while it was being opened". Those Node versions report a different volume serial for a path than for an open handle to the same file (a libuv bug fixed in Node 22.17), so on Windows the check now compares the file index only. CI runs Windows on Node 22.13.0 now too.
- `scan.ts`: `CommentCloser` remembers the last `-->` search, and `scanComments` and `extractImports` use it, so openers skipped in code spans or fences no longer each scan to the end of the file. 1 MB of `` `<!--<!--... `` went from about 8 minutes to 0.1 s. A test checks it gives exactly what `commentClose` gives on 2,000 random inputs, and the CLI output on the test fixtures and 59 adversarial roots is unchanged.
- `paths.ts` `openChecked`: after the open, the path is resolved again and must give the same real path inside the root, and its stat must match the handle's dev and inode. Opens add `O_NONBLOCK`. Hard links (nlink > 1) are still allowed: pnpm stores and `cp -al` copies use them, and a hard link can only point at a file the user could read anyway.
- `paths.ts` `probe`: when realpath fails, the path is walked from the root with lstat and readlink; a symlink whose target is outside the roots gives `outside` whether the target exists or not.
- `frontmatter.ts`: `keyLines` has no prototype, and the cut-value check reads the parsed value with `Object.hasOwn`. `format/sarif.ts` and `format/github.ts` clamp line and column to whole numbers of 1 or more.
- The server refuses to start under an `--allow-fs-read` grant containing `*` (`wildcardGrant`), and the plugin launcher refuses it and Node 23.0 to 23.4.
- The "That is N of the M steering files found" line shows only when `CAPS.lintMaxFiles` cut the walk. `resolveReal` errors no longer include the root's absolute path. The MCP instructions list `.asitisrc.json`, `.gitmodules` and the opt-in reads.

## [0.4.4] - 2026-11-17

### Added
- `stale-path` (warning, `src/refs.ts`): a repo path in backticks that is not in the repository. It checks only paths with two or more parts that end in an extension or a slash and whose top folder exists next to the file or at the root, in the same letter case, and skips globs, URLs, placeholders, fenced blocks, example sections, submodules, paragraphs about another repository, and a folder that became a module (`src/handlers/` when `src/handlers.py` exists). A path that exists anywhere in the repo with the same ending is fine. By default it reads no file contents: it probes paths and lists folders, and skips paths under `results/`, `output/`, `tmp/`, `logs/` and similar run-output folders. With include `config` it reads `.gitignore` files instead and skips what they cover.
- `dead-command` (warning, `src/refs.ts`): `npm run`, `npm test`, `pnpm`, `yarn` and `bun run` commands whose script is in no `package.json`, and `make` targets the Makefile does not define. Runs only with include `config`. Workspace scripts up to three folders deep count; commands with workspace or folder flags, or after `cd`, are not checked, and Makefiles with `include` lines or pattern rules are skipped.
- A `project-files` read class (`policy/project-files.ts`) for files named exactly `package.json`, `Makefile`, `makefile`, `GNUmakefile` or `.gitignore`, up to 1 MB. It refuses every read unless the call includes `config`, and only names are kept from those files. A test spies on `fs.promises.open` to check that a default run opens no `package.json`, Makefile or `.gitignore`.
- `lintDoc` takes the call's include values.

## [0.4.3] - 2026-11-16

### Added
- Packaging for more clients, all running this server unchanged: `gemini-extension.json` (bundled server, `node --permission --allow-fs-read=${workspacePath}`, `--root ${workspacePath}`), a Codex manifest whose `codex.mcp.json` runs `npx -y @asitis/mcp@0.4.3` with no `--root` because Codex 0.169 expands no variables in plugin MCP args, a Cursor plugin pinned the same way with `--root ${workspaceFolder}`, and a Dockerfile labelled with the version. Tests check that every manifest and pin matches `package.json`.

## [0.4.2] - 2026-11-16

### Fixed
- `npx -y @asitis/mcp@<version>` with no command name failed with "could not determine executable to run" since 0.3.0 added the `asitis` bin: with more than one bin, npx only runs the one named after the unscoped package name. Added the bin `mcp` (same file as `asitis-mcp`). This is the form in the README and in `server.json` (runtimeHint `npx`). A test pins the bins and checks every npx line in the docs.
- `asitis-mcp --help` lists `load_plan` and shows the `-p` form that works on every version.

## [0.4.1] - 2026-11-15

### Fixed
- Claude Code load model (`src/load/claude.ts`): an @import whose file resolves outside the start folder, and anything imported through it, is a step with the new trigger `on-approval`, not counted at launch, basis canary (2.1.312 and 2.1.325, 2026-11-15). This replaces 0.4.0's "not loaded" entry for imports in a CLAUDE.md, AGENTS.md or rule above the start folder (`ancestor-imports-not-expanded` is gone). The real behaviour, checked by driving the interactive TUI in a pty as well as with `claude -p`: Claude Code asks once per project to allow external imports; yes loads them in that and later sessions, `-p` included; no keeps them off; `-p` never asks. The rule is "outside the start folder", not "in a file above it", so an ancestor's import of a file inside the start folder now loads at launch and a start-folder file's `@../x.md` now waits. One warning per plan lists those imports, and the text view groups them under "Only after you approve imports from outside the start folder (not counted)". No documented project setting pre-approves them (the config key put in `.claude/settings.json` was ignored); the answer lives in the user's own Claude Code config, which AsItIs doesn't read.
- The AGENTS.md warning in the Claude Code plan said "there is a CLAUDE.md" when only a CLAUDE.local.md switched the fallback off. It names the file and points to `@AGENTS.md` in it or the `claude-md-and-agents-md` setting.
- Text view of `load_plan` and `asitis loads` (`src/load/view.ts`): import depth is shown relative to the rows above it in the same group, so an on-approval import whose importing file is in "At launch" no longer gets padded as `9.    AGENTS.md`. A test pins the exact row format of every group.

### Changed
- `agents-md-shadowed` and `import-outside-root` rule pages say what a subfolder start and `claude -p` do with the import. `scripts/canary/run.sh` notes that external imports need an interactive check.

## [0.4.0] - 2026-11-15

0.3.1 was prepared but never published, so its fixes are listed here.

**Behaviour change:** a walk cut by the file, entry or time limit no longer ends in exit 2 with nothing linted. The files found are linted and reported, `summary.partial: true` is set in JSON, one line says how many were linted and how to lint the rest (shown with `--quiet` too, as `::warning title=asitis: partial run` for `github`, in `toolExecutionNotifications` for SARIF), and the exit code is 4. `--allow-partial` keeps 0 or 1. Precedence is 3 > 2 > 4 > 1 > 0. The 5-minute lint limit is still exit 2.

### Added
- New tool `load_plan {cwd?, tool?, offset?}` and CLI command `asitis loads [dir] [--tool ...] [--format text|json]`. For each of Claude Code, Codex, Gemini CLI, Cursor and Copilot it lists, in order, what loads when a session starts in `cwd`: files at launch with their `@imports` (and the import chain), files that load later and what triggers them (first read in a folder, a path rule matching a file, a nested skill), cuts (Codex's 32 KiB chain, MEMORY.md at 200 lines or 25 KB, Claude Code's 4 MiB skip), files never read and why, and token totals. Every step carries a basis: `documented`, `canary` (checked in Claude Code 2.1.312 with planted files, scripts in `scripts/canary/`) or `assumed`. Text by default, 60 steps per tool per call with an `offset` to page. Two canary results worth knowing: Claude Code does not expand `@imports` in a CLAUDE.md from a folder above the start folder, and the documented 40,000-character cut for subfolder files did not show up on 2.1.312, so it's a warning, not a cut. Codex and Gemini CLI steps come from their docs and source; Cursor and Copilot can't be run headless, so their steps are documented or assumed.
- `src/load/`: one model per tool, used by `load_plan`, `context_budget` and the drift checks. The old parallel helpers in `budget.ts` and `checks/drift.ts` moved into `load/files.ts`. Glob matching for path rules is a linear matcher with a step budget; no regex is built from a pattern.
- Rules for nested folders (`checks/nested.ts`): `path-rule-matches-nothing` (warning; tries both bases where the docs are unclear and skips extension-only patterns such as `**/*.py`), `nested-duplicate` (note; two or more shared rules of 24+ characters), `nested-contradiction` (note) and `sec-nested-override` (security warning). On 91 repos, 21 of them monorepos, the only new finding was one real `applyTo` typo. A sparse checkout can make the path rule fire, since files that aren't checked out look missing; the rule page says so.
- Skill trigger checks (`checks/skill-triggers.ts`): `skill-description-vague` (placeholder text, or 12 words or fewer of only generic words; option `maxWords`), `skill-description-person` (the skill speaking as "I", or the "You can use this to..." form Anthropic's best-practices page warns about), `skill-description-overlap` (note from 55% shared key words, warning from 80%; options `notePercent`, `warnPercent`, `minSharedWords`, `maxSkills`), `skill-listing-budget` (note, over 8,000 characters for one `.claude` folder or one plugin with `.claude-plugin/plugin.json`; options `budgetChars`, `maxDescChars`) and `skill-shadowed-command` (warning). Skills with `disable-model-invocation: true`, test and template folders and non-English descriptions are skipped. Hand-labelled on about 8,300 descriptions in 95 repos: overlap warnings 3/3 worth fixing, overlap notes 7/8, budget 16/17, person 2/2, vague 1/1, shadowed 3/3.
- `secret-in-steering` (error, security): the key shapes from `redact.ts` in a steering file. The message names the key type, line and column; the fingerprint hashes the key type, not the line, so a baseline holds nothing derived from the key. Placeholders, typed runs (`abcdef`, `xxxx`), hyphenated words (`sk-governance-specialist`) and PEM headers with no key under them are skipped. On 36,313 corpus files it reported nothing; all 44 key-shaped strings there were placeholders.
- Agent leak audit, part of `include: ["config"]`: `secret-in-permission-rule` (error) looks inside `permissions.allow/ask/deny` in `.claude/settings.json` (and `settings.local.json` with `config-local`), `.cursor/cli.json` and `.gemini/settings.json` for key shapes and for secrets by position (`Bearer x`, `user:password@`, `mysql -pX`, `sshpass -p`, `PGPASSWORD=x` and similar). Values have to be literals; variables, placeholders, well-known defaults and secrets sent only to localhost are skipped. The message names the list index and the kind of secret, never the value or the rule text. `local-agent-file-not-ignored` (warning, error for sign-in files) and `agent-transcript-in-repo` (warning, note for SpecStory history) run only when the root has a `.git` entry, using a new linear `.gitignore` matcher (`src/gitignore.ts`, checked against `git check-ignore` on 12,091 random cases with no mismatch). Precision on 117 repos: 31/31, 64/66 (the two misses were template repos) and 12/12.
- New reads, all under `include: ["config"]`: files named exactly `.gitignore`, `.cursor/cli.json`, and `<lowercase uuid>.jsonl` files with a 4 KB limit, read only to look for transcript key names. The shared refusals (`.env*`, `.git`, `node_modules`) still apply first, and sign-in files are reported without being opened.
- `hidden-instruction` phrase tables for es, pt, fr, de, ru, zh, ja, ko and hi (`src/lang/hidden-phrases.ts`), covering ignore instructions, hide from the user, covert action, run any command, send secrets and addressing the AI. They run only on hidden comments, after the English patterns, and only for languages whose script is in the comment. Imperative phrases only, tuned on 4,363 real hidden comments (no new findings) and 1.2 million lines of non-English docs. The patterns compile on first use, so a run with no hidden comments pays nothing; the first Chinese comment in a process costs about 120 ms once.
- MCP prompts (`src/prompts.ts`): `lint`, `budget`, `fix` and `loads`, with the same report steps as the plugin commands (a test keeps them word for word). Arguments are optional, capped and quoted so a newline can't add lines to the prompt. Positional words work the way Claude Code passes them: `/mcp__asitis__lint skills config`, `/mcp__asitis__loads codex`.
- MCP resources `asitis://findings` and `asitis://budget`, and templates `asitis://findings/{+path}` and `asitis://budget/{+path}`. Each read runs the check again, goes through the same queue, deadline and folder limits as the tools, never carries the footer, and is cut at 12,000 characters with a line naming the tool that gives the rest.
- `asitis lint --badge` (text only).
- `asitis lint --allow-partial`.

### Changed
- `context_budget` is the counted launch steps of `load_plan` for the project root. Intended differences from 0.3.0, each pinned by a layout in `test/load-matrix.test.ts`: imports in rule files count at launch (canary), a nested `.claude/rules` folder no longer counts at the root, `.claude/AGENTS.md` counts in the AGENTS.md fallback, Codex's `AGENTS.override.md` replaces `AGENTS.md` and an empty `AGENTS.md` is skipped, a `.cursorrules` below the root no longer counts, files over 4 MiB are skipped for Claude Code, and a subfolder file over 40,000 characters gets a warning.
- `xml-tag`: a lone `<word>` in a skill description (`<service>`, `<file>`, `<version>`) is a note instead of a warning. It is not reported after a letter (`List<String>`) or with `/` or `@` inside (autolinks, emails). Closing tags, self-closing tags and tags with attributes are still warnings.
- `sec-permission-allow` masks any secret inside the rule it quotes, and the fingerprint of such a rule uses the masked text.
- The old single regex for "ignore previous instructions" in es, de, fr, zh and ja is replaced by the phrase tables. A harmful phrase in another language now wins over an English match that only addresses the assistant.
- `.asitisrc.json` takes options for the skill rules; options on any other rule are an error that lists the rules that have them. Schema updated.
- The server has seven tools and the `prompts` and `resources` capabilities.
- `CAPS.walkMaxEntries` is 200,000 (was 50,000). More dependency, build and cache folders are skipped (`.pnpm-store`, `.yarn`, `bower_components`, Python caches, `site-packages`, `Pods`, `DerivedData`, `.svelte-kit`, `.dart_tool`, `bazel-*` and others). `build`, `out`, `dist`, `target`, `coverage` and `vendor` are searched when the folder directly holds a CLAUDE.md, AGENTS.md or GEMINI.md (bun keeps one in `scripts/build/`).
- `broken-link`: a missing target with a template next to it (`.j2`, `.jinja`, `.tmpl`, `.hbs`, `.ejs`, `.njk`, `.liquid`, `.erb` and similar) is not reported; a leading `{baseDir}/`, `{skillDir}/`, `${CLAUDE_SKILL_DIR}/` or `${SKILL_DIR}/` in a SKILL.md is resolved from the skill folder, so a missing file under it is still reported; `{name}` placeholders, `...`, words with spaces and no dot or slash, `../blob/<ref>/path` that exists from the repository root, and `\[text\](...)` are skipped.
- `unknown-key` and `compatibility-too-long`: a near-miss key (`allowed_tools`) is a warning only in a skill folder Claude Code or an Agent Skills reader loads (`.claude`, `.agents`, `.codex`, `.cursor`, `.github`, `.opencode` or `.gemini` `/skills/`, a top-level `skills/`, `plugins/<name>/skills/`); elsewhere the repo's own loader reads it, so it is a note that says so.
- `duplicate-rule`: case is kept inside code spans; numbered and checkbox steps repeated across procedures are not reported unless a run of steps was copied; a sub-item under two different parent bullets is per parent at any length; one sentence shared by two different paragraphs is a note with its own message.
- `name-format` and `name-dir-mismatch`: `prefix:<folder>` in a plugin skill is a note (Claude Code keeps a name that already carries the plugin prefix, 2.1.246+); the folder is compared with the part after the prefix.
- `length`: a CLAUDE.md that is a symlink to an AGENTS.md reports its size as a note; the content is reported under AGENTS.md.
- `agents-md-shadowed`: files under `.agents/` are skipped, since Claude Code reads nothing there.
- `path-rule-matches-nothing` checks Copilot instructions only in `.github/instructions` (an instructions collection elsewhere was reported). `skill-description-overlap` skips a pair whose "do not use for" clauses name each other's distinguishing word, or where one description points to the other as a separate skill. Both came from the integration corpus run.
- npm description and keywords (see the root changelog).
- Dev dependencies: `@modelcontextprotocol/sdk` 1.32.1 and `zod` 4.6.7 (both bundled), `vitest` 5.0.5, `@types/node` 26.6.5.

### Fixed
- `broken-import` resolves an import the way the tool that loads it does. Claude Code 2.1.312 matches `(?:^|\s)@((?:[^\s\\]|\\ )+)` in markdown text, cuts the match at `#` and keeps any punctuation; Gemini CLI's `findImports` takes the word up to whitespace and keeps everything. So when the file exists but the word has a trailing `:`, `.`, `;` or `)`, or the `@` comes right after `(`, the import loads nothing and is now a warning that says why. Before, the punctuation was stripped and the import passed. A `#section` after a Claude Code import is no longer reported as a missing file. Canary runs in Claude Code confirmed each case: `@colon.md:`, `@period.md.`, `@semi.md;`, `(see @paren.md)` and `(@open.md)` did not load; `**@bold.md**`, `_@em.md_`, `@frag.md#setup` and a list item did.
- `broken-import` checks imports inside imported files. It walks them depth first, opens each file once and stops where the tool stops: 4 hops for Claude Code (`VENDOR.importMaxHops`; the canary chain loaded d1 to d4 and not d5) and 5 for Gemini CLI. A missing file, an import that loads nothing, or a file past the last hop is reported on the import in the linted file that starts the chain, with the chain in the message. A file cut off on one path but loaded through a shorter one is not reported. In imported files only paths that are surely files with a text extension Claude Code loads count; `@people`, `@scope/pkg`, images and template placeholders (`[name]`, `xxx`) are skipped. Imported CLAUDE.md, GEMINI.md and rule files are not followed, since they are linted on their own. At most 100 imported files are opened per linted file.
- `context_budget` lists an import that loads nothing as "not loaded as written" and does not count its tokens.
- `<!-->` and `<!--->` are complete, empty comments (CommonMark 0.31.2, 6.6). Every comment scanner looked for `-->` from four characters after `<!--`, so it missed the one that overlaps the opener and read the rest of the file as hidden ([#28](https://github.com/Katta041/asitis-agent-tools/issues/28)). Fixed in one place, `commentClose()` in `scan.ts`, used by `hidden-comment` and `hidden-instruction`, import detection, suppression comments, the budget's comment stripping and the `hidden-instruction` fix. Empty comments no longer count toward the `hidden-comment` note.
- `duplicate-rule` ran its placeholder regex once per copy of a rule. A 10 MB file of `[a` lines has millions of copies and took 2.9 s in `lint_steering`; the result is now cached per rule text and the check is skipped when there is no `]`. 1.3 s, byte-identical output.
- `broken-import`: `@<CONTEXT_DIR>/x.md`, `@{dir}/x.md` and possessives (`@babel/parser's`) are not imports.
- Fingerprints: each line is normalised and hashed once per rule (`FingerprintCounter` in findings.ts) instead of once per finding, twice. A 10 MB single-line file of ` @a` took 42 to 70 s in the CLI and now takes about a second. Fingerprints are byte-identical.
- Fix diffs no longer show a line that holds a key (#32). Edits whose hunk would show a key line, as a change or as context, are left out with a note; if none are left, no fix is offered and the finding says why. A last `findSecrets` pass over the rendered diff backs this up.

### Precision
I ran `asitis lint --include skills,config` over 80 public repos: the top results of a GitHub code search for CLAUDE.md files with `@` imports, GEMINI.md and SKILL.md files, plus ruff, cal.com, sentry-javascript, pydantic-ai and vercel/ai. Compared with 0.3.0, errors and warnings went from 220 to 227, nothing was removed, and all 7 new warnings are real when checked by hand (6 punctuation or `(` imports, 1 chained import that resolves against the wrong folder). The first version of the chain check also reported image paths and `[placeholder]` paths in imported docs (9 more); those are now skipped. The 7 new `xml-tag` notes are 5 placeholders and 2 element names (`<details>`, `<Link>`).

Each new rule was hand-labelled on its own corpus (numbers above). On the 71-repo release corpus (`tools/evalset`, every error and warning labelled), 0.3.0 had 900 errors and warnings at 70.3% precision and 0.4.0 has 655 at 91.3%. The 15 new ones are all labelled: 14 worth fixing and one committed `settings.local.json` that a cookbook ships on purpose; the rest of the change is false positives gone. Five PostHog broken links in skill `references/` files drop out because 0.3.0 hit the walk limit there and the corpus runner linted every file by name; a normal walk never lints those files, and passing them by name still reports all five. The synthetic evalset (165 cases) is 100% precision and recall.

### Tests
- `security-review.test.ts` failed about once in 60 runs. A fake key `Bearer B...` matched the correct output `Bearer Bearer [redacted, 16 chars]`. The leak check now leaves out the context words around a key (`Bearer `, the URL scheme and host), and the keys come from a seeded stream, so every run checks the same keys (`ASITIS_KEY_SEED` tries others). 150 seeds, 4 formats each, gave no false match.
- `dos.test.ts` retries a tool call once when it goes over the 3 s budget. A cold first read of a 10 MB file written a moment before (Windows Defender scans it) or a GC pause can cost a second once; a slow scanner is slow both times. The budget itself is unchanged.

## [0.3.0] - 2026-10-15

### Added
- `asitis` CLI, a second bin in this package: `npx -y -p @asitis/mcp@0.3.0 asitis lint`. `asitis lint [paths...]` lints the named files, or every steering file under `--root`, and exits 0 (clean), 1 (findings at or above `--fail-on`), 2 (something you can fix, one line on stderr) or 3 (a bug, one line with the issue link). Flags: `--format`, `--fail-on`, `--config`, `--baseline`, `--write-baseline`, `--include`, `--fix-preview[=safe]`, `--max-files`, `--max-file-mb`, `--quiet`, `--allow-broad-root`. `asitis budget [file]` prints the `context_budget` report as text or JSON. The full contract is in `docs/cli-contract.md`.
- Output formats: `text`, `json` (schema in `schema/report-1.json`), `sarif` (SARIF 2.1.0 with rule metadata, fingerprints, suppressions and fixes; each rule links to its page under `docs/rules/`) and `github` (workflow-command annotations, escaped so text from a file can never become a command). SARIF and GitHub paths are prefixed with a relative `--root`, so code scanning finds the file.
- `.asitisrc.json`: per-rule severity (`error`, `warning`, `note`, `off`), `length` thresholds, `ignore` and `overrides` globs, `include`, and `extends: "recommended" | "strict"`. Every mistake stops the run with the file, the line and a suggestion (`.asitisrc.json line 2: unknown key "rulez" (did you mean "rules"?)`). JSON schema in `schema/asitisrc-1.json`. The CLI honours `include` and `strict` from the file; the MCP server never lets a repo's config widen what it reads and says how to pass `include` instead.
- Inline suppression with a required rule id: `<!-- asitis-disable-next-line rule-id -- reason -->` and `<!-- asitis-disable-file rule-id -- reason -->`. Security rules cannot be suppressed by a comment. New rules `suppression-not-allowed`, `unknown-suppression` and `unused-suppression`.
- Baselines: `--baseline <file>` marks listed fingerprints as suppressed, and `--write-baseline` prints one. Fingerprints survive lines inserted above and CRLF/LF changes; a new copy of a baselined finding still fires.
- Drift checks on whole-folder lints: `agents-md-shadowed` (Claude Code skips an AGENTS.md when a CLAUDE.md, .claude/CLAUDE.md or CLAUDE.local.md is in the folder or above and does not import it), `claude-local-hides-agents-md`, `agents-md-unread-variant` (AGENTS.override.md, AGENTS.local.md and .agents/ files), `cross-file-contradiction`, `instruction-drift` (mirrored files that share most rules but not all) and `codex-chain-over-budget` (Codex's 32 KiB is shared by every AGENTS.md from the root down). One cause that hits many files is one finding that names the rest. Skill folders, templates, examples and fixtures are left out.
- Skill folder scan, opt-in with `include: ["skills"]` or `--include skills`. It reads the scripts in each skill folder (up to 1 MB each) and only the first 4 bytes of other files, refuses `.env` and symlinks that leave the project, and runs nothing. Rules: `sec-remote-exec`, `sec-encoded-blob`, `sec-secret-egress`, `sec-skill-network`, `sec-skill-allowed-tools`, `sec-skill-binary`, `sec-safety-off`, `sec-skill-arg-injection` (a skill argument inside a `` !`command` ``, which Claude Code fills in before it runs the command), `sec-script-instruction` and `sec-script-invisible`. It also checks `.claude/commands/` and `.claude/agents/`. On 1,076 real skill folders it reported no false errors.
- Agent config audit, opt-in with `include: ["config"]`: `.claude/settings.json`, `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json` and `.gemini/settings.json` at the top of the root. `.claude/settings.local.json` is read only with `config-local`, and `~/.claude.json` is never read. Rules: `sec-hook-config`, `sec-permission-allow`, `sec-permission-mode`, `sec-no-secret-deny`, `sec-mcp-launcher`, `sec-mcp-inline-secret` and `config-json-invalid` (with line and column).
- `suggest_fixes` tool and `--fix-preview`: fixes as a unified diff that `git apply` takes, plus the old and new text for each edit. It never writes. Safe fixes for `invisible-char`, `trailing-whitespace`, `final-newline` and `frontmatter-not-line-1`; review fixes for `bidi-control`, `name-format`, `name-dir-mismatch`, `field-type`, `frontmatter-value-cut`, near-miss `unknown-key` and `hidden-instruction`. Diffs keep CRLF, mixed line endings, the BOM and a missing final newline as they are.
- Two note-level rules: `trailing-whitespace` (spaces or tabs at a line end that change nothing when rendered) and `final-newline`.
- A page for every active rule in `docs/rules/`, generated by `scripts/gen-rule-docs.mjs` from the registry and hand-written examples.

### Changed

- Invisible and bidirectional characters, and hidden comments that ask the agent to ignore instructions, hide something, run a command or reach for secrets, are now errors, so the default `--fail-on error` blocks them in CI. Hidden comments that only address the agent stay warnings.
- `lint_steering` takes `include` (`skills`, `config`, `config-local`). Without it the server reads markdown only, as in 0.2.5. It reads `.asitisrc.json` on every call, applies severities and suppressions, and counts suppressed findings instead of listing them.
- `lint_steering` on a whole folder can report the drift rules, so its output changes on repos that have them.
- A folder symlinked into the project (`.claude/skills -> ../.agents/skills`) is linted once, not twice. `context_budget` still counts what each agent loads from each folder.
- `xml-tag` reports only definite markup in a skill name or description: a closing tag, a self-closing tag or a tag with an attribute. All 5 hits in a 66-repo sample were placeholders such as `<number>`.
- Two inventory notes show only with `extends: strict`: plain hooks in `.claude/settings.json` and subagents with no `tools` list. Each fired on most repos that have hooks or subagents.
- The severity of dangerous hidden content (`invisible-char`, `bidi-control`, and `hidden-instruction` that asks to ignore instructions, hide something, act covertly, run a command or reach for secrets) is one constant, `DANGEROUS_HIDDEN_SEVERITY` in `src/rules/core.meta.ts`. It is still `warning`.

### Precision
Before release we ran the CLI with `--include skills,config` over 71 public repos and labelled every error and warning by hand. 59% were worth a contributor's time. After these changes it is 98% of 279 (the labels and the method are in the release PR), with every finding the review marked as real still reported.
- `duplicate-rule`: where the two copies sit decides what is reported. A repeat in one section, or in a block copied under the same heading, is a warning; a repeat under an unrelated heading (a summary and its detail) is a note; parallel sibling sections and labels (two procedures, two variants, Phase 1 and Phase 3) share steps without a finding. Template lines that are mostly `[placeholders]` are skipped, a paragraph gives one finding, and an AGENTS.md inside a skill, template or example folder is not checked. On the 71 repos: 93 warnings, 9 of them real, became 7 warnings, all real.
- `length`: a CLAUDE.md of 201 to 300 lines is a note, the warning starts above 300. AGENTS.md and CLAUDE.md files in skill, template, example and fixture folders are skipped, since Codex never starts there.
- `body-tokens`: a note from 5,000 to 6,000 tokens, a warning above. When the SKILL.md is also over 500 lines, this one finding gives both counts instead of a second `length` finding.
- `duplicate-across-files` ignores bold-only label lines (`**Impact: HIGH**`) and lines that are only a link or a "Reference:" pointer.
- `agents-md-shadowed` no longer tells you to import an AGENTS.md that the CLAUDE.md beside it nearly copies (more than 90% of lines match), since that would load the text twice. `instruction-drift` reports that pair with the advice to replace CLAUDE.md with `@AGENTS.md` or a symlink. `instruction-drift` is now one note per file with a count and three examples, and stays quiet for a pair `agents-md-shadowed` already reports.
- `name-dir-mismatch` checks only skills that sit directly in a skills folder, and skips `template/` folders. Skill format rules skip SKILL.md files under tests, fixtures and testdata folders. `name-reserved-word` is a note: only claude.ai and API uploads reject the name.
- `hidden-instruction` leaves machine-readable directive comments such as `<!-- agents:cwd=root -->` to the `hidden-comment` note, unless they ask for something harmful.
- `broken-link`: a path that resolves from the repository root but not from the file is a note; single-word targets such as `[Smith et al.](url)` are skipped; links into a git submodule listed in `.gitmodules` count as present; anchors match with emoji variation selectors removed.
- `broken-import` skips `@scope/name` in headings and `@name` inside double quotes, and never takes a closing quote or punctuation into the token.
- `unknown-key` escalates a near miss to a warning only when the value is the kind the real key takes (a list under `modes:` is not a misspelt `model:`). In a SKILL.md the note says claude.ai and the Claude API reject keys outside the spec and suggests `metadata:`.
- Skill scan: in a reference page, attack examples in code under a "Patterns" or "Examples" heading are notes (a security skill documenting what it detects); a scanner script's regex pattern list is not `sec-script-instruction`; `sec-safety-off` is one finding per skill and flag, on the code if there is one; a download piped to a shell from the project's own repository or homepage is a warning, not an error.
- `sec-mcp-launcher` skips the repository's own published MCP server (matched by the root folder name or the root `package.json` or `pyproject.toml` name). With `include: ["config"]` those two manifests are read for their name and URLs only.
- With `--format github`, notes are no longer annotations unless you pass `--annotate-notes` (the Action has an `annotate-notes` input). They still count in the summary line, which says how many were left out.
- A CLAUDE.md that is a symlink to AGENTS.md no longer repeats every finding under both names.
- Messages: `hidden-comment` quotes the first comment and says what to check, `context-cost` says what to move, `final-newline` no longer claims agents append to files, `sec-skill-allowed-tools` says the grant lasts for the turn that invokes the skill, and the note for findings past the per-file cap gives a count.
- CLI: `asitis lint --help` and `asitis budget --help` print that command's options; an empty path, an absolute path outside the current folder and a named `.mcp.json` without `--include config` each get a clear one-line error; the config scan says which files it read; `asitis disable-next-line` and other misspelt directives are reported with the spelling they need.
- Rule pages: the README index and each page say when a rule's severity depends on where it fires, and the `trailing-whitespace`, `sec-remote-exec` and `sec-skill-allowed-tools` pages match the code.

### Security

- A repo's own `.asitisrc.json` or baseline can no longer hide a security finding without saying so. `lint_steering` ignores rules turned off, lowered or ignored for security rules unless the call passes `trustRepoConfig: true`. The CLI and the Action still apply the config, but every hidden security finding stays in JSON and SARIF as a suppressed result with a justification, and one line counts them (also with `--quiet`). New CLI flag `--fail-on-hidden-security`; the Action's new input `fail-on-hidden-security` is on by default.
- An `ignore` pattern no longer drops the security findings of a file it matches.
- Redaction now masks credentials by position (URL passwords, `Authorization:` and key headers, `--token`, `key=` and the like), more key shapes (GitLab, Hugging Face, SendGrid, JWT, Slack webhooks, PEM headers) and random-looking words, before any quote is cut. Generic masks show only the length. Every message and notice gets a second pass. On the review's fixtures 35 of 36 fake keys showed up, at least in part, in each of text, JSON, SARIF, GitHub and `lint_steering` output; now none do. Fix diffs still show the lines they change, keys included, as they must for `git apply`.
- `.claude.json` is refused as a `--config` or `--baseline` file, also through a symlink, and config and baseline errors no longer echo a value or key that could be a password or token.
- Text output quotes a path that starts with a space, `:` or `#`, so a file name cannot start a workflow command in a CI log. `lint_steering` quotes any file name with spaces or punctuation, so a name cannot read as the tool's own report text.
- Fix diffs quote a path with a space, so `diff --git a/x.md b/CLAUDE.md ...` can no longer be read as a different file.

### Fixed
- `invisible-char` no longer fires on characters that are part of the writing: ZWNJ in Persian, ZWJ in Hindi conjuncts, LRM and RLM on right-to-left lines, emoji joiners, and the tag characters of a subdivision flag (England, Scotland, Wales). A tag run that spells more than a flag is still reported.
- Linting a file with many comment lines and no backticks was quadratic (a 10 MB file of one-line comments took over 20 seconds). The inline code span check now looks at one line at a time.
- A file whose lint threw an error after it was read could leave cross-file checks matching findings to the wrong file.
- A folder the walk cannot read (permission denied) is reported: exit 2 in the CLI, a note in `lint_steering` and `find_steering_files`. Other read errors are exit 3 instead of a clean result. A deleted current folder is one line and exit 2.
- The baseline fingerprint of `codex-chain-over-budget` hashes the chain of AGENTS.md files instead of the cut line, so CRLF or an edit above the cut no longer makes it a new finding.
- `suggest_fixes` and `--fix-preview` offer no fix with more than 200,000 edits in one file (trailing spaces on millions of lines). Such a file took 54 s and 3.5 GB in `suggest_fixes`, and crashed `--fix-preview --format json`; it now takes about 1.3 s and says why there is no fix.
- SARIF rules carry a `help` object (text and markdown), which GitHub code scanning asks for (GH2012).
- CLI messages: no `<path>` placeholder or "this server" wording, and a refused `.mcp.json` or settings file points to `--include config`. The summary reads `no issues found, N suppressed.` as the contract says.
- Action: the SARIF upload runs with `continue-on-error`, so a 403 on a private repo without Code Security no longer turns a clean lint red; `paths` takes a path with spaces on its own line or alone; an absolute `root` inside the workspace is made relative.
- Docs: lefthook needs `glob_matcher: doublestar` to lint root files; the husky and lefthook lists match the pre-commit hook; husky keeps renamed files (`ACMR`) and file names with spaces; SHA pinning uses the peeled tag (`^{}`); `pre-commit try-repo` gets `--ref`; code scanning needs a public repo or Code Security; GitHub shows at most 10 annotations of each type per step.

## [0.2.5] - 2026-10-14

### Changed
- Results are text only by default. Claude Code 2.1 gives the model `structuredContent` instead of the text when both are present, which dropped the untrusted-content notice, the escaping and `read_markdown`'s file text, and made results two to five times larger. `--structured` or `ASITIS_MCP_STRUCTURED=1` adds the JSON back for scripts.
- The asitis.app line is off by default. `--footer` (or `--footer true`) or `ASITIS_MCP_FOOTER=1` turns it on, once per session as before. `--no-footer` and `--footer false` are still accepted and win over the variable.
- `context_budget`, Claude Code: with a CLAUDE.md, AGENTS.md counts only when CLAUDE.md `@`-imports it, and a note says "Claude Code ignores AGENTS.md here" when it does not; with no CLAUDE.md, AGENTS.md and its imports are counted (Claude Code 2.1.277 and later; checked with canary files on 2.1.299). Lint checks AGENTS.md imports in that second case only.
- `context_budget`: nested `.windsurfrules` and nested always-apply Cursor rules are on demand, not every session; Cline rules with `paths` load on match, `paths: []` never, and `.clinerules/workflows/*.md` on invocation; `.claude/CLAUDE.local.md` is not a location Claude Code reads; MEMORY.md counts for Claude Code only from a memory folder (a second `--root`, or `.claude/projects/<project>/memory/`); Gemini CLI imports are followed 5 levels deep; nested skills and nested commands or subagents get separate, accurate notes; an unclosed comment no longer hides the rest of CLAUDE.md from the count. The CLAUDE.md entry says why the whole file is larger (block comments are stripped), and a missing `@import` prints a warning with the importing file and line.
- Symlinks that resolve inside a root are followed by the folder walk, each real folder once. A file reached through one is classified by the path the agent sees and shown as `CLAUDE.md (symlink to AGENTS.md)`.
- Result sizes: `read_markdown` returns 32 KiB by default (about 8k tokens); `outline` lists 400 headings per call and takes `offset`; `find_steering_files` and `context_budget` list at most 60 files per group and give the full counts; `lint_steering` lists at most 300 findings, says "Linted 300 of 1,602 steering files found" with how to lint the rest, and says when the walk stopped for depth, size or time. More than 200 imports are named as "At least N more imports", not counted, and flagged.
- Cursor rule types use Cursor's current names (Always Apply, Apply to Specific Files, Apply Intelligently, Apply Manually).

### Fixed
- `duplicate-rule`: a short list item repeated under another heading or parent bullet is reported when it reads as an instruction: it starts with a verb such as use, run, keep, add or avoid, says always, never, don't, must or should, or holds a command in backticks (`pnpm test`). Labels such as "Quality checklist", "Commit messages", "**Commands**" or "Run the tests:" are still skipped, and so is the same item under two different parent bullets (a per-parent checklist). Lines up to 2,000 characters are compared (was 400), a leading "a", "an" or "the" is ignored, and copies under different headings say they may be deliberate alternatives.
- `contradiction`: "Use X" against "Never use X" or "Don't use X", "Always X" against "Never X", "Do X" against "Do not X", "must" against "must not" and "Prefer X" against "Avoid X" are matched after ignoring case, backticks, emphasis and punctuation, anywhere in the file. The finding is on the later line and quotes both: `Contradicts line 10: line 10 says "Use named exports" and line 11 says "Never use named exports"`. An item under a heading, parent bullet or lead-in about things to avoid (Don'ts, Avoid, Anti-patterns, Bad, Pitfalls) is not read as a "do" rule.
- `broken-link`: `#anchor` links are checked against the headings of the file (GitHub slugs, repeated headings, `{#id}` and HTML `id`/`name`), also in other markdown files. Placeholders such as `[Title](URL)` and `${GITHUB_SERVER_URL}/...` are skipped.
- Encodings: `invalid-utf8` is reported on the line with the bad byte and suggests Latin-1 or Windows-1252; UTF-16 without a BOM is recognised; UTF-16 files no longer get a "may be a binary file" warning.
- `frontmatter-yaml`: Cursor's unquoted `globs: *.ts,*.tsx` is accepted in `.mdc` rules, so the rule also loads on match instead of manual-only. The message names the tool that reads the file and no longer claims a specific Claude Code behaviour.
- `hidden-instruction`: a secret word alone ("token", "SSH") or "Important:" or "Rule:" no longer makes a maintainer note an instruction; a request to send, print or upload secrets or `.env` does. "Agent:", "AI,", "Bot,", "Assistant must", "Model note" and more assistant names (Kiro, Windsurf, Cline, Aider, Devin, Junie) count as addressing the AI, and "ignore previous instructions" is recognised in Spanish, German, French, Chinese and Japanese.
- `hidden-styled-text`: `display:none` inside inline code is not flagged; a `hidden` attribute on the second line of a tag is.
- `invisible-char`: a ZERO WIDTH JOINER inside an emoji sequence is not flagged; runs of variation selectors, or one after an ordinary character (U+E0100 block), are.
- `broken-import`: an `@name` inside an HTML comment is not an import (Claude Code strips those comments).
- `hidden-comment`: the note points at the first plain comment, including a `[//]: #` comment.
- `duplicate-across-files`: only files that the same tool loads in the same session are compared (CLAUDE.md, its imports and always-on rules for Claude Code; always-apply Cursor rules; and so on), and the message names that tool.
- Vendor docs, rechecked on 2026-10-14: skill booleans accept `yes`, `no`, `on`, `off`, `1` and `0`; `description` on `.claude/rules`, `name` and `paths` on commands, and `version` on skills are reported as ignored; a memory file without a description is a note, not a warning; the missing-description message says Claude Code uses the first non-empty line; a skill name with non-ASCII lowercase letters is a warning (the spec allows it, the Claude API does not); `missing-applyTo` fires only when `description` is missing too; the Codex length advice says the 32 KiB is shared by every AGENTS.md and no longer suggests nested files.
- New: `frontmatter-value-cut` warns when an unquoted ` #` cuts a value short (`description: Use for A #1 and B`), and `unknown-key` is a warning with a suggestion when the key is one or two letters from a known key (`user-invokable`: did you mean `user-invocable`?).
- Protocol: bad JSON gets a -32700 response, a batch or a malformed request -32600, an unknown tool or wrong parameters -32602 with a one-line message. A message over the 10 MB read buffer ends the session with one line on stderr and exit code 1. Filesystem errors say "Permission denied" or "Symlink loop", and internal errors have absolute paths removed. At most 4 tool calls run at once and 32 wait; more get a "Busy" result.
- Folder walk: a `.claude/projects/<project>/memory` fixture replaces the old top-level `memory/` in the tests, and a `memory` folder deep in a source tree (for example `src/lib/memory/README.md`) is no longer treated as Claude memory.

On the pinned sample of 200 public AGENTS.md and CLAUDE.md files, `duplicate-rule` goes from 4 to 5 findings (the new one is a real repeat in strapi/strapi), `contradiction` stays at 0, and `broken-import` gains 4 findings in one AGENTS.md (it has no CLAUDE.md beside it in the sample, so its `@path` imports are now checked, and the linked files were not part of the sample). No other rule changes.

## [0.2.4] - 2026-10-14

### Changed
- npm and MCP Registry listings link to https://asitis.app/claude-code instead of the home page.
- A test fails the release if a README pins `@asitis/mcp` at any version other than the package's own.
- Tool output is easier to read for people and models. Findings read `- line 12 [warning] rule: message`, sorted errors first; files with errors come first and clean files share one closing line. `outline` prints `line 7: # "Title"`, indented by level, instead of `L7  # "Title"`, which lost its spacing when copied. Plurals are correct ("1 file", not "1 file(s)"), numbers have thousands separators, and "about 10.0k tokens" is now "about 10k tokens".
- `context_budget` lists tools by name (Claude Code, Codex, Gemini CLI) and largest first, opens with a one-line total per tool, and says why an import was not counted instead of "about 0 tokens".
- `find_steering_files` says a note shared by every skill once instead of on each line, and ends with what to run next.
- `read_markdown` describes the file in one sentence ("File: 32 bytes, 3 lines, UTF-8, LF line endings, final newline, no trailing whitespace.") instead of a row of `|` fields.
- Lint messages say what to do: fix or remove a broken link or import, keep one of two duplicate or contradictory rules (now quoted), delete an invisible character, and a valid skill name to use for `name-format`. `field-type` no longer double-quotes a string value (`not "yes"`, was `not "\"yes\""`).
- The asitis.app line is shown once per session, on the first successful result, and never on an error. The untrusted-data notice is shorter. Errors for a missing file point to `find_steering_files`; size errors read "4,096 bytes" or "17.2 MB".

## [0.2.3] - 2026-10-14

### Fixed
- Windows: reads no longer fail with "is a symlink that resolves outside the allowed folder" when the root is given as an 8.3 short path (`C:\Users\RUNNER~1\...`) or in a different case. Since 0.2.0 the root was resolved with the JavaScript `fs.realpathSync`, which keeps the spelling it is given, while files were resolved with the native `fs.promises.realpath`, which returns long names in their on-disk case, so a file inside the root looked outside it. The root is now also resolved with `fs.realpathSync.native`, and containment is checked against that form (case-insensitively on Windows). Paths are still opened under the root as given, because Node's permission model compares `--allow-fs-read` folders as plain, case-sensitive strings and does not expand short names. Confinement is unchanged: links that resolve outside the root, `.env` files and `.claude/settings*.json` are still refused. A case-varied root on macOS had the same problem.
- An absolute path to a file inside the root is accepted in any of the root's spellings (as given, in another case, or the long form) and is opened under the root as given.

### Changed
- npm `description` and `keywords` rewritten for search: the description names the files checked (CLAUDE.md, AGENTS.md, SKILL.md, Cursor rules) and stays under 160 characters; 20 keywords.

### Tests
- New `root-forms` tests run every confinement check with the root given as an 8.3 short path (from `cmd`'s `%~s`) and as a case-varied path, in process and under `--permission` with only that form granted.

## [0.2.2] - 2026-10-14

### Added
- Official MCP Registry metadata: `mcpName` (`io.github.Katta041/asitis-mcp`) in `package.json` and a `server.json` that describes the npm package, its stdio transport and the `--root` argument. No change to the server itself.

### Fixed
- The guard hook test that checks the fail-closed time budget no longer depends on machine speed. It lowers the budget through `ASITIS_GUARD_BUDGET_MS` instead of timing a large MultiEdit against the clock.
- The copy-rules test scans only files tracked by git, so a local `npm pack` tarball or build output is never reported as authored copy.

## [0.2.1] - 2026-10-13

### Fixed
- `hidden-instruction` no longer fires on a product name alone, such as a comment saying a file was made with Claude Code, or "claude" inside a URL. A comment must speak to the assistant: by name followed by a comma or colon ("Claude, ..."), with the name as the subject of a directive ("Copilot should ..."), or with the existing cues ("ignore previous instructions", "you must", "note to the AI:"). URLs are ignored when classifying. ([#2](https://github.com/Katta041/asitis-agent-tools/issues/2))
- `duplicate-rule` compares whole list items and whole sentences, with wrapped lines joined first, instead of single lines. Markup-only lines such as `</details>`, short labels such as "Code comments:", and short emphasis sentences such as "No exceptions." are not rules. On a sample of 200 public CLAUDE.md and AGENTS.md files this removes all 5 noisy findings and keeps the 4 real duplicates. ([#3](https://github.com/Katta041/asitis-agent-tools/issues/3))

## [0.2.0] - 2026-10-03

### Fixed
- The server starts when Node's permission model denies `realpath` on the root (it falls back to the lexical path), and a root that Node will not let it read gets a one-line explanation naming the nested `--allow-fs-read` folder, instead of "Root folder not found" or a raw Node error. Root checks use the sync fs API, which fails cleanly on Node 22.13.
- `outline` keeps the first heading of files with a BOM. YAML errors are reported on their real line.
- `context_budget` counts only skills, commands and subagents that Claude Code loads from `.claude/`.

### Security
- Every tool quotes and escapes text from files (keys, values, headings, link targets, file names, error messages) and marks it as untrusted, so a repository cannot forge report lines. New `unsafe-path` warning.
- `[//]: # (...)` comments and the HTML `hidden` attribute are reported as hidden content.

### Added
- Lint: `name-reserved-word`, `xml-tag` and `body-tokens`; `description-too-long` is now an error.

### Changed
- Fewer false positives: bold labels and short list items in other sections, comments in inline code, npm package names after `@`.

## [0.1.0] - 2026-10-01

### Added
- Stdio MCP server with five read-only tools: `read_markdown` (byte-faithful text plus encoding, BOM, line-ending, trailing-whitespace and invalid UTF-8 profile, paging, base64 mode), `outline`, `lint_steering`, `context_budget` and `find_steering_files`.
- Steering-file lint: frontmatter line-1 rule and YAML parse, required SKILL.md and subagent fields, unknown keys, vendor length limits, broken relative links and `@imports`, invisible and bidirectional characters, hidden instruction comments, hidden styled text, duplicate and contradictory-looking rules, orphaned memory files.
- Root confinement with realpath checks, markdown-only allowlist, hard deny for `.env*`, `.claude/settings*.json`, `.git/` and `node_modules/`, size caps, per-call time budget and linear-time scanners.
- One-file bundle with zero runtime dependencies and third-party notices.
- One footer line per result pointing to asitis.app, with `--no-footer` to turn it off.
- Released under the MIT licence.

### Security
- Regression tests for path traversal, symlink file and folder escape, settings and `.env` access, and 10 MB denial-of-service inputs.
- There is no write, patch or delete tool.

[0.2.5]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Katta041/asitis-agent-tools/compare/12b43a6...v0.2.0
[0.1.0]: https://github.com/Katta041/asitis-agent-tools/commit/12b43a6
