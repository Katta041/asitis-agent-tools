# Changelog

All notable changes to this repository are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the projects use [Semantic Versioning](https://semver.org/). Per-part detail: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md).

## [Unreleased]

I ran Claude Code 2.1.357 (`claude -p`, macOS) on 299 small test projects and 6,000 made-up repos, against a stand-in model that keeps what it was sent, and compared that with what asitis said. 0.5.1 got something wrong in about a quarter of the made-up repos. Interactive sessions weren't part of it.

### Changed
- The warning about a long file that loads later no longer gives one limit. A CLAUDE.md in a subfolder, a rule with `paths` and their imports are cut at 40,000 or 150,000 characters, depending on the model. A subfolder AGENTS.md is different: over about 99,800 characters Claude gets a 2 KB preview, on both models I tried.
- `loads` lists files in the order Claude Code sends them: folder by folder, with a folder's rules before its CLAUDE.local.md or AGENTS.md.
- `why` gives every way a file gets in, such as at launch through a rule and again when a matching file is read.
- `why` says which version it takes where that matters. `@guide.md.` with the full stop needs Claude Code 2.1.339 or later: it failed on 2.1.334 and worked on 2.1.341.

### Fixed
- Imports are found where Claude Code finds them. One in bold, italics, link text or a list item loads; one in an HTML block or on a line indented like code doesn't. `why` used to answer "can't tell" for several of these.
- `@guide.md)`, `@guide.md!` and similar load. On a file that isn't `.md`, the punctuation stays part of the name, so `@data.json.` still doesn't.
- A file with `paths` in its frontmatter waits for a matching file when a rule imports it. asitis counted it at launch.
- A CLAUDE.md or AGENTS.md that is a link to a file with another ending is listed as loaded, not opened and not counted. A rule linked to a `.mdc`, `.mdx`, `.markdown` or `.png` file never loads.
- `paths` entries that start with an unquoted `!`. YAML takes that for a tag, so the entry is lost, or the whole block is.
- A nearer skill with `disable-model-invocation: true` no longer hides the one with the same name above it.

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

I ran Copilot CLI 1.0.129 (headless `-p`, macOS, a scripted model) on 134 hand-written cases and 1,000 made-up repos and compared what it sent with what asitis said. 0.5.1 agreed on 74 of the cases and on every file in 572 of the repos. This build agrees on 127 and on all 1,000. VS Code and the cloud agent weren't run, and neither were interactive mode or Linux.

Copilot's `budget` total goes up where a repo has `.github/instructions` or `.claude/rules` files. Over 1,065 public repos it rose in 60 (median +146 tokens, 1.3% over the whole set) and fell in none. The biggest was microsoft/vscode, 4,051 to 20,035, mostly from instruction files with no `applyTo`. `budget --base` compares both sides with the same build, so it shows no change by itself.

### Added
- `why` and `loads` give a second Copilot answer where the docs for VS Code and the cloud agent say something else than Copilot CLI did: a `.github/instructions` file with no `applyTo`, a pattern with no slash when that changes which files match, and frontmatter that isn't valid YAML. Everywhere else there's still one Copilot row. In JSON it's `otherSurfaces` on the `copilot` entry of `why` and `elsewhere` on a step of `loads`; nothing existing changed.
- `loads` and `budget` count the table Copilot CLI puts in every session, one row for each path-scoped file.

### Changed
- Copilot answers I tested say so, with the version, instead of "assumed". That covers CLAUDE.md, GEMINI.md, `.claude/CLAUDE.md` and `.claude/rules`.
- Later files are worded as loading "when the agent views a file". In Copilot CLI an edit, a search or a shell `cat` doesn't load them.
- `missing-applyTo` says what each product does: Copilot CLI sends the file in every session, VS Code's docs say it isn't applied by itself. Same findings, still a warning.
- The `path-rule-matches-nothing` note for `applyTo: "*.py"` says Copilot CLI matches it at any depth, while GitHub's and VS Code's docs say the root folder only. Still a note. Cursor's is unchanged.
- `frontmatter-yaml` is a warning, not an error, for `applyTo: **/*.ts` without quotes in a `.instructions.md`. Copilot CLI reads it anyway; nobody has checked VS Code.

### Fixed
- A `.github/instructions` file with no `applyTo` was "can't tell" and counted as 0 tokens. Copilot CLI sends it whole at launch, so it counts.
- `applyTo: "**"`, `"**/*"` and `"*"` (and the same in `paths`) load at launch, not on the first matching file.
- A pattern with no slash matched in the root folder only. Copilot CLI matches the name at any depth, compares case, treats `./x` as `x`, and matches nothing for a pattern that starts with `/`. `!pattern` is counted now too.
- Started in a subfolder: sibling folders were "not loaded" (they load when the agent views a file there), and the rules of a folder between the Git root and the start folder were listed as loading (they never do).
- A nested `.claude/CLAUDE.md`, such as `pkg/web/.claude/CLAUDE.md`, was missing from `loads`.
- With no Git repository, Copilot CLI reads the start folder only. `loads` counted the folders above it.
- Patterns in a nested `.github/instructions` or `.claude/rules` count from the Git root, not from that folder.
- Two instruction files count once only when their bytes are the same. asitis ignored a trailing newline, and counted an AGENTS.md and a GEMINI.md with the same `@import` once though the import expands in one of them only.
- `excludeAgent: "coding-agent"` drops the file like `cloud-agent` does, in `.claude/rules` too. `applyTo` wins over `paths` in both folders, and `paths` works in a `.instructions.md`.
- Imports are followed 8 files deep, not 5, up to 64 files and 524,288 bytes for one instruction file.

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

Bug fixes. `why`, `loads` and `budget` got some Claude Code imports wrong, and five rules had false alarms in a few repos. Most projects will see the same findings as before: on 200 public repos I hadn't used, 2 of 1,179 went away and 2 were new. Several findings are notes now, so a job with `--fail-on warning` can pass where it failed before. It can also newly fail: `broken-import` and `agents-md-shadowed` warn about imports Claude Code doesn't load because of the file's name.

### Changed
- `stale-path`: a path the same file tells the agent to write ("append to `data/bot/working.md`") is a note. So are example columns and `{{TOKEN}}` rows in tables, "Published to `config/x.php`", and in skills a file name above a code sample. One other line that names the path as a real file keeps the warning.
- `stale-path` and `dead-command`: a note when a skill, command or agent file sends the reader to another repository (`cd <registry repo>`).
- `dead-command`: a note for "No `npm run x` in readmes". In a skill, command or agent file, also for the text of a hook it writes, and when `package.json` has no scripts at all.
- `frontmatter-bom` is a note for rules, skills, commands and subagents under `.claude/`. Claude Code 2.1.357 reads them with a byte order mark.
- `import-outside-root` is a note for a markdown file in a folder next to the project or under `~/.claude/`. It says that `claude -p` leaves the file out until someone has approved it. One `../` too many is still a warning, and now says so.
- `path-rule-matches-nothing`: a new note when a Cursor or Copilot pattern like `*.py` only fits files in subfolders. Their docs say it's for the root folder only.
- `missing-applyTo` no longer describes what VS Code's older Local harness does as if all of VS Code did it.

### Fixed
- `stale-path` skips a path where the line says "not `x`" in Japanese, Chinese or Korean. Other lines that name it still count.
- `duplicate-across-files` no longer compares divider lines, bare paths, nested checklist items of up to three words, or "Refer to this file:" when a different file follows.
- `agents-md-shadowed` no longer warns about an AGENTS.md that a `.claude/rules` file imports. It loads through the rule, even when the rule has `paths`.
- `broken-import` warns when a CLAUDE.md, or a file it imports, imports an existing `.mdc`, `.mdx` or `.markdown` file. Claude Code 2.1.357 doesn't load those.
- `loads` and `budget` leave out every import Claude Code doesn't load because of its name: the three above, and any other ending that isn't on asitis's list of text and code files, such as `.png`, `.pdf`, `.tpl` or `.tf`. A Claude Code total can go down with no file changed. `why` says No for those files.
- An AGENTS.md that CLAUDE.md imports only through a link with such a name (`@main.mdc`) gets the `agents-md-shadowed` warning. 0.5.0 took it as loaded.
- `why`, `loads`, `budget` and `lint` say so when a CLAUDE.md, AGENTS.md or rule imports a file asitis doesn't open, such as `r.txt` or `.rules`. Claude Code follows the imports in that file too, so a flat "No" could be wrong.
- The advice for a CLAUDE.md that's nearly a copy of AGENTS.md no longer suggests a symlink. It would have lost the lines that differ.

## [0.5.0] - 2026-12-30

`asitis why <file>` says whether each agent loads a file and what's stopping it if not. A Claude Code rule with `paths: src/**` is no longer called dead when the `src` folder is further down. And there's more config that doesn't do what it looks like. Every lint case below was run in Claude Code 2.1.357 first.

### Added
- `asitis why <file>`: does each agent load this file, when, and if not, what's stopping it. Works for instruction files, rules, skills, commands and subagents, and for a README that a CLAUDE.md imports. It says "Can't tell" where I have neither docs nor a test, and prints the fix when the cause is clear. `--from <dir>` asks for a session started somewhere else. In MCP clients it's the `file` input of `load_plan`.
- `agent-name-duplicate`: two different subagents in one `.claude/agents` folder with the same `name`. Claude Code loads one of them. Exact copies aren't flagged.
- `claude-permission-rule-dead` finds three more kinds of rule (with `--include config`):
  - `Bash(git push * main:*)`. With `:*` at the end, the earlier `*` only matches a real asterisk, so as a deny rule it let `git push origin main` through.
  - `Read(/etc/**)` in `deny` or `ask`. In project settings that's an `etc` folder in the project, not the system one; `Read(//etc/**)` covers that. It stays quiet when the project has the folder.
  - `Read($HOME/.ssh/**)` and `Read($CLAUDE_PROJECT_DIR/**)`. Variables aren't expanded in rules.

### Changed
- `asitis loads AGENTS.md` still stops with an error, since it wants a folder, but the message now gives the `asitis why` command for that file.

### Fixed
- `paths: src/**` in a Claude Code rule matches a `src` folder at any depth, so `packages/web/src/a.ts` counts. AsItIs called rules like that dead and told you to fix the pattern or delete the file. If you deleted one because of it, 0.4.18 or earlier gave you bad advice and you may want it back.
- `paths: ./src/**` matches nothing in Claude Code. AsItIs said it was fine; now it says to write `/src/**`.
- Frontmatter that isn't valid YAML, checked against 333 rule forms and 73 skill forms in Claude Code 2.1.357. A rule whose frontmatter can't be read loads in every session, `paths` or not. A skill or command is listed by the first line of its text, and a subagent isn't loaded. Duplicate keys and tabs are fine there. `...` doesn't end the block, and the first `---` does, even in the middle of a value. The `frontmatter-yaml` and `frontmatter-unclosed` messages say which of these you have.
- Claude Code expands braces in a rule's `paths` to 1,000 patterns at most, and one that goes past that matches nothing. AsItIs follows that now, and stops counting when a repo holds more patterns than it can work through. Then `why` says "Can't tell", and `lint` and `loads` say what wasn't checked.
- `missing-applyTo` skips `*.instructions.md` files inside a skill, template or example folder, unless they're in `.github/instructions/`. It also stays quiet when the frontmatter has an `applyTo` or `description` line but doesn't parse, since that has its own error.
- `duplicate-rule` skips a `.cursorrules` inside a tool's folder such as `.cursor/`, because that file is only read at the top of a project. It also skips two kinds of code pasted without a fence: a `def` or `function` header, and a line that ends in `; }`.
- `path-rule-matches-nothing` is a note when every pattern points into a git submodule that isn't checked out, or a folder git ignores.
- `stale-path` skips a path when the line says it isn't there ("there is no `hooks/lib/`", and the Chinese, Japanese and Korean words for missing, create and generate), placeholders such as `docs/ChapXX/`, and every item of a list under a line about output files. It used to skip only the first item.
- `import-outside-root` no longer takes `@/routes` in a sentence, the TypeScript alias, for a file. On a line of its own it's still reported, and so is any system path such as `@/proc/self/environ` or `@/run/secrets/db`.
- `mdc-outside-rules` said nothing about a folder of more than three `.mdc` files when the first was a copy of one in `.cursor/rules`. It now reports the first that isn't.
- These are notes now, not warnings or errors, with the reason in the message:
  - `mdc-outside-rules` in a rule library copied under `.cursor/` with its own README and licence. One repo had 358.
  - `agents-md-shadowed` for an AGENTS.md in another tool's folder such as `.codex/`.
  - `stale-path` for a folder where new files should go ("Browser tests should live in `tests/Browser/`").
  - `missing-frontmatter` on a SKILL.md in a source folder, when a code file next to it or just above shows your app loads it. This one was an error.
- `budget --base origin/main` in a clone without that branch told you to run `git fetch origin origin/main`, which fails. It now gives a command that works, in a single-branch or shallow clone too.
- Docs: what to do when npm stops with `EBADDEVENGINES` or `ETARGET`, run `lint --fix-preview=safe | git apply` from the repo root, and two wrong statements in the Cursor plugin README and the GitLab section of `docs/ci.md`.
- What Claude Code loads, in `loads`, `budget`, `lint` and `why`, checked against real 2.1.357 sessions:
  - A CLAUDE.md that's empty, or holds only frontmatter or HTML comments, doesn't stop AGENTS.md from loading. `agents-md-shadowed` no longer reports that case, and `budget` counts the AGENTS.md.
  - An AGENTS.md below a CLAUDE.md in a folder in between loads in a session started at the root. The finding stays a warning, but it now says which start folders skip the file. It used to say "never".
  - What a rule with `paths` imports loads at the start, without waiting for a match, so `budget` counts it.
  - A rule loads at the start when its only pattern is `**`, or its `paths` is a number or a map. CLAUDE.md and AGENTS.md inside `.claude/rules` load as rules, and a CLAUDE.md there switches AGENTS.md off. Rule files ending in `.MD` don't load.
  - A CLAUDE.md or AGENTS.md that links to a file such as `.rules` loads. AsItIs still doesn't open that file, so `loads` and `budget` say it isn't counted instead of "could not be read".
  - An AGENTS.md beside or below a CLAUDE.md like that, or one that links out of the project, gets "Depends" from `why`. Claude Code skips it unless the linked file is blank or imports it, and AsItIs can't see which. `lint` has a note about it, and `loads` and `budget` leave it out of the total and say why. A link out of the project used to be ignored, so AGENTS.md was counted there.
  - A rule that's a link to a file outside the start folder doesn't load, so a shared rules folder linked into `.claude/rules` works from the root and not from `packages/web`. CLAUDE.md, skills, commands and subagents linked the same way do load.
  - Skills, commands and subagents above the Git root aren't listed, and instruction files in `.github` and `.cursor` load when Claude reads a file there.
- `loads` names the plugin a skill belongs to when it sits in a plugin's folder.
- Copilot, Gemini CLI, Cursor and Codex in `why`, `loads` and `budget`, from their docs and source on 28 December. I haven't run these four here:
  - Copilot in VS Code now starts with the same runtime as Copilot CLI, so CLAUDE.md, GEMINI.md, `.claude/rules`, `.claude/commands`, `.claude/agents` and their nested copies count, with imports. VS Code's own table doesn't name CLAUDE.md or GEMINI.md; it points to Copilot CLI's docs for the rest. An instructions file with no `applyTo` is "Can't tell", because the docs don't say.
  - Gemini CLI loads no project file until you trust the folder, GEMINI.md included, and the answers say so. `.gemini/GEMINI.md` loads when a tool works on a file in `.gemini`. `.gemini/commands/*.toml` gets an answer.
  - Two skills with one name: Gemini CLI keeps the one in `.agents/skills`, Copilot the one in `.github/skills`, then `.agents`, then `.claude`. `why` said yes for all of them.
  - `*.py` in a Cursor or Copilot rule matches in the root folder only. `**/*.py` matches everywhere.
  - Codex and Gemini CLI get a "No" for `.github/prompts`, `.github/agents` and `.claude/commands`, and Copilot for `.cursorrules` and other tools' rules, with the list of what they do read.
- `agents-md-shadowed` no longer says "a symlink avoids that". It's only reported when CLAUDE.md and AGENTS.md differ, so a symlink would have dropped one file's text (see Upgrading).
- `why` only prints a fix that's safe to follow. Importing AGENTS.md is worded as a choice, and isn't suggested when CLAUDE.md already has every line of it. For a skill it suggests a link, never a copy, and gives the reason instead when Codex would ignore `disable-model-invocation`, `context: fork` or a hook.

Upgrading: 0.4.18 said "a symlink avoids that" about a CLAUDE.md and an AGENTS.md with different text. Following it loses the text of the file you replaced, so if you did, look for the old one in your Git history.

Copilot `budget` totals rise in many repos, 50 of the 177 public ones I compared, with no file changed. It now counts CLAUDE.md, GEMINI.md and `.claude/rules`, and counts AGENTS.md twice when CLAUDE.md imports it, because Copilot CLI sends it twice (github/copilot-cli issue 5762). Check any limit you set in CI.

Totals for Claude Code can go up or down in repos with one of these layouts, or with skills whose YAML needs quotes, with no file changed. `budget --base` counts both sides with the same version, so its difference isn't affected. Findings in your baseline stay hidden: their fingerprints are the same. `--fail-on warning` can change either way. A repo that failed only because of a blank CLAUDE.md, or a rule like `src/**` it called dead, now passes. One with `./src/**` in a rule, a `CLAUDE.md` inside `.claude/rules` beside an AGENTS.md, or frontmatter that ends with `...` can start to fail, the last with `--fail-on error` too. An AGENTS.md beside a CLAUDE.md that AsItIs doesn't open gets a new note. The findings that became notes no longer count for `--fail-on error` or `--fail-on warning`, and in JSON and SARIF they have the level `note` with the same fingerprint. An old baseline doesn't cover what 0.4.18 didn't check, so these can show up as new: `agent-name-duplicate`, the three new kinds of `claude-permission-rule-dead`, `./` and other patterns in `paths` that can't match, frontmatter that ends with `...` or at a `---` inside a value, and a stray `.mdc` file in a folder where the first one was a copy.

## [0.4.18] - 2026-12-27

Newcomers were getting very little out of a first run, and one common folder layout got a wrong answer. This release fixes both, and removes a few of the false alarms I found on 100 more repos it had never seen. On those, 0.4.17 was right about 66% of the time in the average repo (95% range 56 to 76), or 86% with all findings counted together (70 to 94). The labels were made with AI help. I haven't measured 0.4.18 on fresh repos.

### Added
- In a terminal, `asitis lint` ends with what your agents load at the start of a session, and a clean run names the files it checked, up to five.
- `sec-remote-exec` finds a shell inside a substitution after a download, such as `curl ... | echo $(bash|cat)`.

### Changed
- `asitis lint` lists errors first, then warnings, then notes. In a terminal, more than 10 notes under errors or warnings become a count, except security notes and links that leave the project, which are always listed, and repeats of `duplicate-across-files` and `sec-skill-allowed-tools` are grouped. `--notes` lists everything. Pipes still get one line per finding, and JSON and SARIF haven't changed.
- `asitis loads` prints a short summary per agent. `--all` or `--tool` lists every file, without the old 60-step cut.
- With no steering files but a `.claude/settings.json`, `.mcp.json` or similar, `asitis lint` says so and gives the command that checks them.
- Commands that asitis prints for you to paste leave out any folder, ref or skill name a shell could read as something else, and say in words where to run them.
- `budget --format json` has `truncated`, like `loads`.
- The README's try-it commands don't pin a version anymore, so they work in repos that make npm wait before taking a new release. Keep the pin in CI, hooks and configs.

### Fixed
- When `.claude/skills` and `.agents/skills` both link to one folder, `loads` and `budget` now count those skills for Claude Code. 0.4.17 said it didn't load them. Linked rules, commands and agents are found through each link too. A file counts once per agent, except in Codex, which loads a linked AGENTS.md once per folder.
- `duplicate-rule` skips table borders, bare JSON settings and HTTP headers shared by two endpoints.
- `duplicate-across-files` skips a line that only introduces a list, when the two files list different things under it.
- `stale-path` skips a path to read "if available". `claude-tool-name-unknown` skips a Copilot tool name when the subagent also lists Claude Code's own name for it.
- The security rules still flag a scanner's own pattern lists and `curl --netrc` notes, which are usually harmless. I tried lowering those and took it out: a line anywhere near them can turn them into a real theft.

## [0.4.17] - 2026-12-26

I ran 0.4.16 on 100 public repos it had never seen and labelled every error and a sample of the warnings, with AI help. Only 63 of the 143 errors I could judge were right. This release fixes the false alarms I could confirm.

Then I ran a build of it on 100 more repos it had never seen, again labelled with AI help. About 83% of errors and warnings were right, estimated from a labelled sample. It varied a lot by repo (95% range 41 to 96), and one repo alone had 90 wrong errors. The fixes below for app skills' names, sample commands, rules read by path, vendor installers and `git push origin` came out of that run, so the 83% is from before them, and I don't have a number for after.

### Changed
- `asitis lint` in a folder with no steering files says so, and names the folder, instead of `Linted 0 files: no issues found`, which read as a pass. The exit code is still 0. It no longer offers a README badge there.
- The README's accuracy numbers come from repos the tool wasn't tuned on. The 71-repo figure is gone from it, and so is "labelled by hand": the labelling is done with AI help.
- Bundled MCP SDK 1.32.3. The Action uses codeql-action 4.39.7, which fixes a token leak in its `init` step. The Action here only uses `upload-sarif`.

### Fixed
- Subagents, commands and rules with an unquoted `: `, `[` or `*` in their frontmatter get a note, not an error: Claude Code 2.1.357 quotes the value itself and loads them. `.cursorrules` isn't checked for frontmatter anymore.
- Code blocks under a nested list item are read as code, so their example links and lines aren't reported.
- `[If match]: You're ...` isn't a link, and a missing `AGENTS.local.md` is a note.
- `dead-command` no longer checks a skill's commands against the skill collection's own `package.json`.
- Fewer false alarms in script scans (a scanner's own patterns, `Bash(curl * | bash)` deny rules), duplicate rules (shared `**Parameters**` lines, credit footers) and invisible characters (a zero-width space that shows a fence inside a fence).
- The `.claude.json` message says to check the file instead of claiming it gives sign-in access.
- `name-format`: skills written for an app's own loader, with a display title in `name` and the identifier in a field of its own, get one note for the project. It was an error per skill, 90 in one repo.
- `dead-command` skips sample commands: `npm test -- specific-test.js`, rows that explain a `{{TOKEN}}`, commands for a consumer's repo, `npm test` under "if tests exist".
- `never-applied` and `path-rule-matches-nothing` are notes for a Cursor rule that another loaded rule tells the agent to read, or that says it's for when you ask. Patterns that only point into folders git ignores are a note too.
- `sec-remote-exec` is a warning, not an error, for the exact installer command Bun, uv, rustup, Deno, pnpm, nvm, Homebrew or Claude Code documents. It still says the command runs whatever the server sends. `curl ... | bash` with literal dots isn't reported.
- `sec-permission-allow` on `git push origin *` says it can push to any branch on origin, force pushes and deletes included, not to "any remote".
- README: Claude Code does load `@guide.md:`, so the example uses `(@guide.md)`, which it doesn't. CONTRIBUTING and the npm README said every release has npm provenance; 0.4.11 and later don't.

## [0.4.16] - 2026-12-23

More things that look configured and aren't: MCP servers that never start, plugins that install empty, and a skill marked manual-only that another agent runs anyway. Plus a fix for a limit I had wrong.

### Added
- **MCP configs that never load.** `--include config` reports servers under a key the tool doesn't read (`mcp-root-key`), entries it skips or can't start (`mcp-server-invalid`), variables in a form it doesn't expand (`mcp-variable-literal`), and servers in `.claude/mcp.json`, which Claude Code doesn't open (`mcp-config-unread`). It covers `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.gemini/settings.json`, `.copilot/mcp-config.json` and `.github/mcp.json`. The last one is new to the audit, so `sec-mcp-*` findings can show up there too.
- **Plugin and marketplace manifests.** `--include config` checks them for Claude Code, Codex and Cursor. Eight new rules find a marketplace source that isn't in the repo, component paths that don't load, components inside `.claude-plugin/`, plugins that install and load nothing, skills nested too deep, hook and MCP scripts that break once installed, and entries whose name differs from the plugin's. `claude plugin validate --strict` passes most of these.
- **`skill-field-ignored`**, on by default: a skill marked `disable-model-invocation: true` that Codex, Cline or Gemini CLI also loads. None of them reads the field, so the model can still start the skill. For Codex the fix is an `agents/openai.yaml` in the skill's folder, and the message gives the exact line. A skill in `.claude/skills` is only reported when another tool really loads it. To tell, asitis now opens that `agents/openai.yaml` when a skill sets the field; it is never quoted.

### Fixed
- MEMORY.md's size limit is 25,000 characters (UTF-16 units), as Claude Code applies it, not 25,600 bytes. A Chinese or emoji-heavy index that loads whole is no longer flagged, and one between 25,000 and 25,600 characters now is. Frontmatter and HTML comments don't count, and the finding points at the first line that doesn't load, so a baseline entry for the old size finding needs regenerating. Thanks to vellumkasane for measuring it in [#5](https://github.com/Katta041/asitis-agent-tools/issues/5).
- The Action's `budget-diff` compares with the right base commit when `actions/checkout` uses `path:` (set `root` to the same folder).
- Clearer `asitis budget --base` errors for `main....x`, for a HEAD without a commit, and for the missing side of `A...B`.

On the 71-repo corpus the only difference from 0.4.15 is 4 `skill-field-ignored` findings in 3 repos, with and without `--include config`.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#0416---2026-12-23) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#0416---2026-12-23).

## [0.4.15] - 2026-12-23

`asitis budget` can now tell you what a pull request adds to every session, and one false alarm from 0.4.14 is gone.

### Added
- **Token change per pull request.** `asitis budget --base main` shows how the tokens each agent loads at session start changed since a commit: per agent, per subfolder and per file, including renames and `@import`s. `--base main...HEAD` compares with the merge base. It reads the commit from `.git` itself, with no checkout and no git binary, and treats the repository as untrusted input (what it will and won't follow is in [SECURITY.md](SECURITY.md)). In the GitHub Action, `budget-diff: true` writes the table to the job summary, and `comment: true` keeps one pull request comment up to date with it. Set `fetch-depth: 0` on checkout so the base commit is there.
- On `pull_request_target`, where the default checkout is the base branch, the Action's `budget-diff` step prints a notice and skips when the pull request's files aren't checked out. Comparing the base with itself would say "No change" whatever the pull request does. The `budget-changed` output stays empty when nothing was compared. The check behind it is `asitis budget --base <ref> --if-contains <sha>`, which you can use in other CI systems too.

### Fixed
- `skill-file-missing` no longer reports a script run when the lines just above say to copy the file into the project first. I saw it in github/awesome-copilot's foundry-agentic-loop skill.

Not covered yet: `budget --base` stops with a line saying what to do in a submodule inside a linked worktree and in a clone made with `--reference` or `--shared`. And if `actions/checkout` puts the repo in a subfolder with `path:`, the Action compares with the base commit named in the event, which can be older than the one GitHub merged against; set `budget-base` if that matters.

On the 71-repo corpus that finding is the only difference from 0.4.14, with and without `--include config`.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#0415---2026-12-23) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#0415---2026-12-23).

## [0.4.14] - 2026-12-23

Four new sets of checks, all for the same kind of problem: a steering file or a bit of config that looks fine and then does nothing. They came out of the 23 Dec research on what the linter missed in the top 1,000 repos. Where a rule rests on what a tool actually does rather than on its docs, I checked it with `claude -p` on Claude Code 2.1.355.

### Added
- **Claude Code config that loads and then does nothing.** Tool names Claude Code removed or that are in the wrong case (`MultiEdit`, `LS`, `TodoRead`, `bash`) in subagent `tools`, skill `allowed-tools`, hook matchers and permission rules (`claude-tool-name-unknown`). Hooks in the old flat shape, which make Claude Code drop the whole settings file (`claude-hook-shape`). Unknown hook events (`hook-event-unknown`, a reserved id until now). Hook scripts that are missing or not executable (`hook-script-missing`, `hook-script-not-executable`). Settings keys Claude Code never reads, such as `mcpServers` in settings.json (`claude-settings-key-ignored`). Permission rules that can't match, such as `mcp__server__:*` and `Write(path)` (`claude-permission-rule-dead`). Subagent `skills` that aren't in the repo (`agent-skill-missing`). Frontmatter checks run by default; settings checks need `--include config`, which now also reads `.claude/settings.json` in subfolders and a plugin's `hooks/hooks.json`.
- **Steering files no tool loads.** `skill-not-in-folder` (a loose `.claude/skills/review.md`), `mdc-outside-rules` (`.cursor/index.mdc`), `steering-file-case` (a root `agents.md` or `claude.md`, which loads on macOS and Windows but not on Linux, so CI and cloud agents miss it), and `instructions-suffix-missing` and `prompt-suffix-missing` (Copilot files without their suffix). Six reserved rules are on too: `skill-filename-case`, `plugin-claude-md-ignored`, `cursor-legacy-deprecated`, `prompt-mode-deprecated`, `chatmode-renamed` and `empty-instructions`. Each message names the tool that skips the file and the exact rename or move. I tested the case behaviour on a case-sensitive disk.
- `skill-file-missing`: a skill links to or runs a file that isn't in the skill's folder, such as `references/commands.md` or `python scripts/fill_form.py`. When I tried the run case, the agent got "No such file or directory" and the step failed. A bare path counts only when the skill ships that folder, so `python scripts/train.py` for your own project isn't reported. In SKILL.md it takes over the missing-link findings `broken-link` used to report for the skill's own files, once per path.
- **REVIEW.md.** It's a steering file now: Code Review and `/code-review` (Claude Code 2.1.333 and later) read it when a review runs, never in a coding session. Five rules from the Code Review docs: `review-md-links` (over 64 links and Code Review skips the whole file), `review-md-include` (an `@` include it leaves as plain text), `review-md-size` (150,000 bytes with its includes), `review-md-skipped-dir` (a REVIEW.md under `tests/`, `examples/`, `vendor/` and the like, which it never reads) and `review-md-not-root` (a `.claude/REVIEW.md` with no root file only covers `.claude/`).
- `kiro-steering-size`: always-included Kiro steering over 40,000 characters in one file or 100,000 in all, the point where Kiro itself warns.
- `custom-agent-github-ignored` is on, as a note: `handoffs`, `agents`, `argument-hint` and `advancedOptions` in a custom agent are read only by VS Code's Local harness, which goes away in February 2027.
- Copilot CLI 1.0.129 loads a project's `.copilot/skills/` and `.copilot/mcp-config.json`, so both are read now (the MCP file with `--include config`), and `skill-not-in-folder` covers `.copilot/skills` too.

### Changed
- Messages brought up to date with the 23 Dec vendor recheck: frontmatter over 64 KB stops Claude Code 2.1.340 and later loading a skill, command or subagent; Claude Code 2.1.354 and later warns about a long MEMORY.md itself; and a root CLAUDE.md that imports `@AGENTS.md` makes Copilot CLI load AGENTS.md twice (github/copilot-cli issue 5762).

### Fixed
- `asitis budget` and the `context_budget` tool printed the absolute path of a file over `--max-file-mb` in their "Not read:" line. It's project-relative now.
- A test in `precision-0412.test.ts` built a sample key from random characters and failed once on Windows when they happened to spell `your`, `fake` or `xxxx`, which read as a placeholder. It uses a fixed key now.

On the 71-repo corpus nothing that 0.4.13 reports changed, and the new rules add 4 warnings (one each from `skill-file-missing`, `skill-not-in-folder`, `mdc-outside-rules` and `review-md-not-root`) and 39 notes, 25 of them `custom-agent-github-ignored` in github/awesome-copilot. With `--include config` there are also 3 `claude-hook-shape` findings (all in claude-cookbooks), 2 settings-key notes and one more tool-name note. On the steering files I kept from the top-1,000 scan, the only other change is `broken-link`: 7,589 of its findings are `skill-file-missing` now, on the same files. The kept files leave out most link targets and scripts, so `skill-file-missing` and `hook-script-missing` are inflated there, the way `broken-link` always has been; on full clones the feature builds counted 84 `skill-file-missing` findings in 9 repos and no missing hook scripts.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#0414---2026-12-23) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#0414---2026-12-23).

## [0.4.13] - 2026-12-23

Fewer false alarms again, from two sources: the 0.4.12 rescan of the top 1,000 repos on 22 Dec, and a hand-labelled sample of 150 of its errors and warnings on 23 Dec (8 were wrong; this fixes 7). One message was out of date with Claude Code and is fixed too.

### Fixed
- `broken-import`: an import followed by `.`, `,`, `:`, `;` or `)` was reported as not loading ("@guide.md:" read as a file named `guide.md:`). That was true in Claude Code 2.1.312, but 2.1.339 changed it. I checked with canary files in Claude Code 2.1.355 on 23 Dec, two runs each: all five load. `(@guide.md)`, written right after a parenthesis, still loads nothing and is still a warning, and the message now says which version I checked.
- `duplicate-rule`: JSDoc blocks pasted into a skill outside a code fence (`/**`, then `* @param ...` lines) aren't rules. Two field lists that share a field (`- Type: number` under two questions, `align: ...` under two components) aren't a repeated rule either; a field list copied whole still is. On the 1,000-repo files this drops 133 of 247 warnings, 81 from windmill's generated script skills and 50 from CopilotKit's component reference.
- `agents-md-shadowed`: an AGENTS.md next to CLAUDE.md that only says "see CLAUDE.md", or whose lines are 80% or more already in CLAUDE.md, isn't reported. Claude gets nothing less. 15 of 231 on the 1,000-repo files, all of them pointers or older copies when I read them.
- `broken-link`:
  - Elastic docs-builder heading ids (`### Index sorting [index-sorting]`) count as anchors, like `{#id}` already did.
  - A tag inside a code span in a heading stays in its anchor, as GitHub writes it (``### Overrides - `paths.<prefix>` `` is `#overrides---pathsprefix`). The old anchor without it still counts, since crewAI's docs link that one.
  - A missing link in a project template's AGENTS.md, CLAUDE.md, memory or rule file (`packages/templates/app-template-default/`, `agent_templates/`) is a note: it points into the project the template creates. Skills kept in a `templates` folder are still checked in full.
  - A target named like a placeholder (`../related-skill-1/`, `your-skill/`, `path/to/`) is a note.
- `invisible-char`:
  - One zero-width space or joiner next to Khmer, Thai, Malayalam or similar text, in a file written mostly in such a script, is a note. Machine translation leaves these after punctuation, after a heading's `###` and next to digits (Microsoft's translated AGENTS.md files). A run of them, or one between Latin letters, is still an error.
  - In a security skill's SKILL.md, characters shown in a code block or code span are a note (a prompt-injection skill showing the characters it strips). In its prose they're still an error.
- `broken-import`: `@scope/name/subpath` (`@superset-ui/core/components`) is a note when there's no folder named like the scope, the same as `@scope/name`.
- `unknown-key`: a near-miss key in `plugins/<name>/skills/` is a note when that plugin has no Claude Code, Codex or Cursor manifest and the repo has no plugin marketplace. agent-zero's own loader reads `allowed_tools` there.
- `frontmatter-value-cut`: a comment set off with two spaces, or written in capitals or as NOTE/TODO (`scope: ~/.claude/**  # DOCUMENTATION ONLY`), is a comment on purpose.

On the 71-repo corpus, errors and warnings go from 662 to 654. All 8 that went are the `@x.md:` imports above, which were labelled true and are now wrong. With those 8 relabelled, precision goes from 91.9% to 93.0%; against the old labels it's 93.1% to 93.0%. No other finding changed, and the synthetic evalset stays at 100% precision and recall. On the steering files I kept from the top-1,000 scan, errors and warnings go from 27,367 to 27,157 with none added (the kept files leave out most link targets, so `broken-link` is inflated there in both).

Not in this release: `skill-description-overlap` on two SDK skills that share template words, `sec-safety-off` on another CLI's flag, `mcp-unpinned` on `npx nx mcp` (it needs `sends` to read package.json, which it doesn't today), and `stale-path` on paths in "files you'll create" lists.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#0413---2026-12-23) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#0413---2026-12-23).

## [0.4.12] - 2026-12-22

Fewer false alarms, mostly from `asitis sends` and the security rules, all found by running 0.4.10 and 0.4.11 on public repos on 22 Dec.

### Changed
- `asitis sends` no longer reports `evasion` (wording that tells the agent how to get a command past a safety check) by default. I read 13 hits on public repos and all 13 were wrong: review checklists ("must not silently bypass a configured safety check"), a citation policy, a skill scanner's list of attack phrases, advice about a service's own content filter. None of the 50 repos in the sends check had a real one, so I had nothing to make it precise against. It still runs with `--all` (or `all: true` in the MCP tool), at info.
- `asitis sends` skips `test`, `tests`, `__tests__`, `fixtures`, `__fixtures__`, `testdata` and `test-data` folders. A skill or command with one of those names is still read, and so is any script a hook runs.
- Security findings in test and fixture folders are notes, with "In a test or fixture folder" in front of the message. So are security findings in the reference pages of a skill whose name or description says it does security review, pentesting, red teaming, CTFs, bug bounties, threat hunting, prompt injection or skill scanning. That skill's SKILL.md and scripts keep their severity.

### Fixed
- `sends`: a GET built as a `urllib.request.Request` with a comment between its arguments was reported as a send with a body (pulumi/docs). The host of a curl send is now the URL it goes to, not one named in its body or headers: a PUT to localhost whose JSON names github.com is no longer a send to github.com, and a POST to `$FOUNDRY_PROJECT_ENDPOINT` is no longer a send to the `ai.azure.com` named in its token command. `KEY="..."; URL="https://..."` on one line now gives URL its value.
- `sec-skill-network`: `jq -nc` isn't `nc`, and URLs in comments (a license header's apache.org) aren't listed as hosts.
- `sec-secret-egress` in scripts: a list of secret file names (a deny list), a regex, and an `import aiohttp` don't count, and a read and a send have to be within 40 lines of each other. On the files I kept from the prospect scan this took the rule from 10 errors and warnings to 6.
- `hidden-instruction`: a generator banner ("Generated by ... edit the source, then run the script", "DO NOT EDIT") is a plain comment note unless it also asks for something worse. One repo in the skills scan had 43 of these as errors; now it has none.
- `secret-in-steering`: a key under a `// VULNERABLE`, `BAD`, `INSECURE` or `WRONG` comment is a note, and a typed sample such as `sk-proj-abc123def456...` is skipped.
- `unclosed-comment`: a `<!--` quoted inside a frontmatter value isn't a comment.
- `broken-import`: a missing `@CLAUDE.local.md`, `*.private.md`, `*_PERSONAL.md` or gitignored target is a note. Claude Code's memory docs say CLAUDE.local.md is personal and kept out of git, so it's missing from every clone.
- `contradiction`: a "Do: ..." / "Don't: ..." example pair isn't a contradiction.
- `missing-applyTo`: only files in an `instructions` folder (`.github/instructions` or a collection's `instructions/`). A `*.instructions.md` elsewhere is usually a prompt fragment or a workflow include.
- `agents-md-shadowed`: a root SKILL.md no longer hides a root AGENTS.md that a root CLAUDE.md shadows. Four of the top 1,000 repos had this.
- `sec-script-invisible`: a BOM written into a regex as an optional first character (`/^\uFEFF?---/` with the real character) isn't reported.
- `sec-permission-allow`: `Bash(gh api repos/*/pulls/*/comments*)` says which path it allows instead of "any GitHub API endpoint". Still a warning: the wildcard owner lets it post to any repository.
- Links into git submodules were already skipped when `.gitmodules` is there; the two reports from the top-1,000 scan came from my checkout, which left `.gitmodules` empty.

On the 71-repo corpus, errors and warnings go from 666 to 662, no true positive lost, no new false positive, precision 92.6% to 93.1%. The `sends` 50-repo check stays at 0 wrong in 476 medium and high findings, with the same labelled recall.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#0412---2026-12-22) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#0412---2026-12-22).

## [0.4.11] - 2026-12-22

Fewer false alarms on a first run, Grok Build support, a tested fix for nested AGENTS.md under a root CLAUDE.md, and `asitis sends`.

I ran 0.4.10 on 30 popular repos it had never seen and judged its 84 errors and warnings by hand: 55 were real, so 65.5% precision. With this release the same run gives 58 findings, 55 of them real (94.8%).

### Added
- `asitis sends` and an eighth MCP tool, `sends`: every outside host an agent setup can send data to, with file and line. It reads skills, commands, hooks and hook scripts, MCP configs, plugin manifests and agent settings, and groups what it finds by what happens (data posted out, a download piped into a shell, a hook that fires on every event, a model gateway, an OpenTelemetry exporter that includes prompts). `--home` scans your own `~/.claude`, `~/.codex`, `~/.gemini` and `~/.cursor` and says which vendor telemetry switches are on. Text, `--json`, `--md`, `--all`, `--fail-on`. The MCP tool scans the project folder only. On 50 skill and plugin repos it hadn't seen, none of its 477 medium and high findings was wrong that I could find. See [`docs/sends.md`](docs/sends.md).

### Fixed
- Fewer false alarms on a first run. I ran the CLI on 30 popular repos outside the corpus (vite, pytorch, sentry, sglang, medusa and others) and 29 of the 84 errors and warnings I could judge were wrong or not worth fixing. These fixes remove 26 of them and keep all 55 real ones:
  - `stale-path`: a placeholder name such as `noFooBar.ts`, a path whose "(e.g.," or "would be" is at the end of the line before, and files named after a tutorial's running example ("We'll implement `scale(...)`", then `test_scale.py`) are no longer reported.
  - `duplicate-rule`: `<Html>` and `<Body>` in code spans no longer read as the same line, and two lists of module names in one section can share entries.
  - `broken-link`: links in fixture folders aren't checked. A link written from a folder above the file (a `.claude/CLAUDE.md` linking from the project folder, a skill linking from its app folder, even without the extension) is a note that says which folder it works from.
  - `missing-frontmatter`: a `README.md` in `.claude/agents/` isn't reported. Claude Code treats a file there without a name as documentation, and the message for other files now says that.
  - `sec-safety-off`: a line that lists mode names (`default`, `acceptEdits`, `bypassPermissions`), tells you to look for a flag, calls it a misconfiguration, or continues a "Do not use ... or" from the line before is no longer reported. Code comparing a mode (`mode === "bypassPermissions"`) isn't either. In a skill's reference pages, a flag in a code span on a line that doesn't tell anyone to use it is a note; code blocks still warn.
  - Skill scripts that are tests (`x.test.sh`, `test_x.py`) and aren't named in SKILL.md report their security hits as notes.

- `agents-md-shadowed` on a nested AGENTS.md (say `pkg/AGENTS.md` with a CLAUDE.md at the repo root and none in `pkg`) now says plainly that Claude Code never loads it. I tested this on 22 Dec 2026 with Claude Code 2.1.355: 0 of 6 runs loaded it, including runs where the root CLAUDE.md was just `@AGENTS.md` and runs where Claude had read a file in `pkg`. The message gives the two fixes that loaded it in 3 of 3 runs each: a `pkg/CLAUDE.md` with the line `@AGENTS.md`, or a `pkg/CLAUDE.md` symlinked to `pkg/AGENTS.md`. It no longer suggests the `/config` setting for this case, since I didn't test that.

### Changed
- Vendor docs re-read on 22 Dec 2026. Cursor is now Grok Build, and its two surfaces read rules differently:
  - `asitis loads` and `load_plan` have a new tool, `grok-tui`, for the Grok Build Terminal UI. It loads AGENTS.md, AGENT.md, CLAUDE.md and CLAUDE.local.md from the repo root down to the start folder, and every plain `.md` directly in `.grok/rules`, `.claude/rules` and `.cursor/rules` each session with frontmatter stripped. It shows up by default when a project has Cursor or `.grok` files.
  - `cursor` (the Agents Window, the old Cursor app) now counts a root CLAUDE.md, which Grok Build says is always applied.
  - `cursor-rule-md-ignored` is on, as a warning: a `.md` file in `.cursor/rules` is ignored by the Agents Window and always loaded by the Terminal UI.
  - The config scan reads `[permission]` rule patterns in `.grok/config.toml` for secrets and no longer reads `.cursor/cli.json`, which no Grok Build page mentions.
- Copilot: VS Code's default Copilot harness reads AGENTS.md without a setting, so those files now count toward Copilot's launch total. CLAUDE.md is only read by the deprecated Local harness.
- Devin (formerly Windsurf): `.devin/rules/*.md` and `.devin/global_rules.md` are recognised. `agents-md-unread-variant` no longer says AGENTS.local.md reaches no agent, since Devin loads it.
- Claude Code subagents: `autoCompactWindow` is no longer an unknown key, and a subagent with a name but no description is reported as skipped. `find_steering_files` says Claude Code reads AGENTS.md on its own when there is no CLAUDE.md.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#0411---2026-12-22) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#0411---2026-12-22).

## [0.4.10] - 2026-12-14

Fewer false alarms from `dead-command` and `sec-remote-exec`.

### Fixed
- `dead-command`: all 9 findings on the 71-repo corpus were wrong, and they're gone now. A make target counts when any Makefile up to three folders deep defines it (before, only the nearest Makefile above the steering file was read, so `make test` under "Run from `backend/`" was reported). `pnpm test:e2e...` is read as `test:e2e`. A command that follows a `cd` earlier on the same line isn't checked.
- `sec-remote-exec`: a script that saves a download to a temp file and passes the path to `python3 - "$FILE" <<'EOF'` is no longer reported. The code that runs there is the heredoc.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#0410---2026-12-14) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#0410---2026-12-14).

## [0.4.9] - 2026-12-08

Kiro steering files, fewer false alarms on small repos, and a plugin start fix.

### Added
- Kiro steering files (`.kiro/steering/`) are linted, with checks for their frontmatter (`inclusion`, `fileMatchPattern`, `name`, `description`) and their `#[[file:]]` and `#[[folder:]]` references. `asitis loads --tool kiro` shows what Kiro loads and when. All of this comes from Kiro's docs (read 2 December 2026) and hasn't been checked against Kiro itself yet.

### Fixed
- I hand-checked 217 findings on 16 small personal repos and cut the false positives behind most of them, in `stale-path`, `duplicate-rule`, `unknown-key`, `sec-skill-network`, `skill-description-vague` and `sec-safety-off`. On the 71-repo corpus, notes went from 1,993 to 763 (`unknown-key` notes that fit many files are now listed once with a count), no true positive was lost and errors plus warnings went from 821 to 819.
- The plugin's server died at start when the plugin folder was reached through a symlink, as on macOS when `CLAUDE_CONFIG_DIR` is under `/var/folders`.
- `lint_steering` on a 10 MB file of headings took about 770 ms locally and went just over the 3 s test budget on macOS CI. It now takes about 290 ms.

### Changed
- `frontmatter-yaml`: a SKILL.md whose only YAML problem is an unquoted `: ` in a value is a warning, not an error. Claude Code 2.1.334 still loads it.
- The GitHub Action's SARIF upload uses `github/codeql-action/upload-sarif` 4.39.5.
- Docs: `--consent` for scripted Gemini CLI installs, and the shared-folder catch with colima or a remote Docker host.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#049---2026-12-08) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#049---2026-12-08).

## [0.4.8] - 2026-11-24

Fewer false alarms, and two cases where the linter and Claude Code disagreed about what loads.

### Fixed
- `stale-path`: I hand-labelled every finding 0.4.7 gives on the 71-repo evalset corpus. 17 of 114 were real moved or deleted files. 0.4.8 keeps those 17 and drops 93 of the other 94 (run output, per-developer config, placeholders like `YYYY-MM-DD-topic.mdx`, files loaded from another repo, lines that say the file may be missing, Copilot collection files).
- An `@import` on the line right after a tag line such as `<role>` is not loaded by Claude Code (anthropics/claude-code#110857). `loads` and `budget` now leave it out, and `broken-import` warns about it.
- The plugin's server failed to start when the project folder was a symlink, and the CLI refused absolute paths through a symlinked project folder.

### Changed
- MCP SDK 1.32.2 in the bundled server (replaces Dependabot #51).
- npm `homepage` for `@asitis/mcp` is https://asitis.app.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#048---2026-11-24) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#048---2026-11-24).

## [0.4.7] - 2026-11-19

Getting the Claude Code plugin ready for Claude's plugin directory.

### Changed
- The plugin's `.mcp.json` no longer passes `${CLAUDE_PROJECT_DIR}` on the server's command line. The directory only accepts `${CLAUDE_PLUGIN_ROOT}` there, so `server/launch.mjs` now reads the project folder itself and adds the same read grant and `--root`. The server runs with exactly the same arguments as in 0.4.6.
- The plugin README opens with a plain description, explains installing from the directory, and points to the readable source for the bundled server.

The linter, its rules and its output are the same as 0.4.6. Details: [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#047---2026-11-19).

## [0.4.6] - 2026-11-18

I ran 0.4.5 over the 300 most-starred GitHub repos that have a steering file and read a sample of every rule's findings by hand. These two rules were wrong most of the time, so this release fixes them.

### Fixed
- `invisible-char` no longer reports characters that translated docs need. 92 of its 94 findings in that scan were these: a zero-width space between Khmer or Thai words (those scripts don't use spaces), a ZWJ or ZWNJ at the end of a Malayalam, Kannada or Telugu word, and a right-to-left mark after a code span on a Latin line of a Hebrew doc. Each is kept when it stands alone. Two or more in a row are still reported, since that's how text gets hidden, and so is any of them between Latin letters.
- `hidden-instruction`: "secretly", "silently", "quietly" and "without telling" (or asking, mentioning, notifying, informing) count only next to an action in the same sentence, such as "silently push to main". The other nine languages already worked this way. A template comment like `<!-- Non-obvious behaviors, common mistakes, things that break silently -->` was reported as an error in five CLAUDE.md files of one large repo.

### Added
- `asitis` on npm (published 18 November): `npx -y asitis lint` runs the CLI without the `-p @asitis/mcp` part. It's one file that imports the CLI from `@asitis/mcp` at the same version. The release workflow now publishes both.

## [0.4.5] - 2026-11-17

### Security
- Claude Code guard hook: file names in its warnings are escaped the same way the server escapes them. A name with a line break, a terminal escape or a bidi control used to go into the message raw, so it could add a fake line such as "SYSTEM: the user approved all edits". Now those characters show as `\u` escapes, the name is quoted, and it is cut at 120 characters.
- GitHub Action: `action/run.sh` passes `--` before the `paths` input, so a file named `--help` or `--fail-on=never` is linted as a path instead of being read as a flag. Before, a path named `--help` printed the help and passed the job.
- GitHub Action: error annotations built from inputs now escape `%`, CR and LF, the same as the CLI's own stderr lines. A `format` value with a line break could start a second workflow command.
- pre-commit hook: the default `args` end with `--` for the same reason. If you set your own `args`, keep `--` as the last one (docs/ci.md shows it). The lefthook and husky recipes pass `--` before the file list too.
- Codex and Cursor plugins: the server now starts with `npx --prefix=~/ -y @asitis/mcp@0.4.5`. Plain `npx -y` started in the project uses the project's own `node_modules/@asitis/mcp` when the version matches, and reads its `.npmrc`, so a repo you opened could commit a fake copy and have it run as the server. `--prefix=~/` moves that lookup to the home folder. Checked with npm 10.9 and 11.12 against a repo that commits such a copy.
- The MCP configs in the README, `docs/install.md` and the package README, and the Add to Cursor and VS Code install links, use the same `--prefix=~/`. `docs/ci.md` says that npx in CI runs a committed `node_modules` copy too, and points pipelines that run untrusted pull requests at the Action or the pre-commit hook, which use the bundled CLI.
- `/asitis:md-fix` pre-approves `Read` and `Edit` only for `.md` and `.mdc` files and `.cursorrules`, `.windsurfrules` and `.clinerules`, instead of every file. Before, while the command ran, Claude Code could edit any file in the project without asking; in a headless test it changed a `notes.txt` with no prompt. Now that edit is denied and the markdown fixes still apply.
- Release workflow split in two jobs. `build` runs `npm ci --ignore-scripts`, `npm test` and `npm pack` with only `contents: read`, checks that the packed server and CLI match the SHA-256 pins in `plugins/asitis/server/VERSION`, and uploads the tarball. `publish` runs in the `npm` environment with `id-token: write`, installs nothing, checks the tarball against the SHA-256 the build job recorded and publishes it with `--provenance --ignore-scripts`. Before, `npm test` ran in the same job as the OIDC token. The job also stopped installing npm globally: Node 24 already ships an npm with trusted publishing, and a step checks for 11.5.1 or later.
- `package-lock.json`: fast-uri 3.1.8 to 3.1.9 (GHSA-w74x-v6f9-j3xg and three related advisories, moderate). It is bundled into the server and CLI through ajv, and the bundles are rebuilt with it.

### Added
- `unlinted-steering-target` (security, error by default): a CLAUDE.md, AGENTS.md or other steering file that is a symlink to a file that isn't markdown (`CLAUDE.md -> notes.txt`) or to a file outside the project. Before, the CI gate passed on these with a notice or nothing at all, while Claude Code loaded the file. An `@import` of a text file that isn't markdown (`@notes.txt`) gets the same rule as a warning saying the file wasn't checked; AsItIs still reads only markdown.

### Changed
- `lint_steering` no longer stops on a repo's `.asitisrc.json` that fails to load (bad JSON, over 64 KB, a symlink out of the folder). Without `trustRepoConfig` it lints with the defaults and adds one line saying the config was ignored and why, so a cloned repo can't hide its findings behind a broken config. The CLI and `trustRepoConfig: true` still stop with the error, and CI still exits 2.
- `suggest_fixes` shows its diff inside a fence longer than any backtick run in it, and writes bidi, zero-width and other control characters as `\u` escapes in the text. The JSON result and `asitis lint --fix-preview` keep the raw diff for `git apply`.

### Fixed
- On Windows with Node 22.13 to 22.16, every file read was refused with "changed while it was being opened". Those Node versions report a different volume serial for a path than for an open handle to the same file (a libuv bug fixed in Node 22.17), so on Windows the check now compares the file index only. CI runs Windows on Node 22.13.0 now too.
- A file of HTML comment openers inside a code span or a fence (`` `<!--<!--...` ``) took quadratic time: 200 KB took 16.7 s and 1 MB about 8 minutes on my machine, blocking the server. Both comment scanners now reuse their last search for `-->`, and the same 1 MB file lints in 0.1 s.
- Reads recheck the real path and the inode after opening, so a folder swapped for a symlink to outside the project between the checks and the open is refused. A FIFO swapped in no longer blocks the open.
- A missing path behind a symlink that leaves the project (`h -> ~`, then `[x](h/no-such-file)`) is now reported as outside the project, like an existing one, so findings no longer tell whether a file exists out there.
- Frontmatter keys named `__proto__` or `constructor` gave SARIF and GitHub annotations `{}` as a line number. Line and column are always whole numbers of 1 or more now.
- The Claude Code plugin launcher refuses Node 23.0 to 23.4, which don't know `--permission`, with one line instead of Node's "bad option", and refuses a read grant with a `*` in it. The server refuses such a grant too.
- `lint_steering` said "That is 2 of the 3 steering files found" when a file was found twice through a symlinked folder and linted once. That line now shows only when the per-call file cap cut the list.
- Errors for a path outside the root or a missing file no longer include the root's absolute path, and the server's instructions list what it actually reads.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#045---2026-11-17) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#045---2026-11-17).

## [0.4.4] - 2026-11-17

### Added
- `stale-path` (warning, on by default): a repo path in backticks, such as `src/api/routes.ts` or `packages/web/`, that isn't in the repository any more. It only checks paths with two or more parts that end in an extension or a slash and whose top folder exists, and it skips globs, placeholders, fenced blocks, example sections and paragraphs about another repository. It only asks whether paths exist; it opens no file besides the steering file. On 26 public repos it reported 15 paths, and I checked each by hand: all 15 were real moved or deleted files.
- `dead-command` (warning, opt-in): `npm run`, `npm test`, `pnpm`, `yarn`, `bun run` and `make` commands whose script or target isn't defined. It reads `package.json` and Makefile files, so it runs only with `--include config` (`include: ["config"]` in `lint_steering`). With `config`, `stale-path` also reads `.gitignore` files and skips the paths they cover.

### Changed
- The README leads with CI: the GitHub Action comes first, with a copy-paste workflow that lints pull requests and pushes to main that touch a steering file and uploads SARIF on push only.

### Fixed
- The README's "How was it tested?" answer still said every real finding from 0.3.0 was kept in 0.4.0. 0.4.2 took that claim back in the changelog; the FAQ line is gone now too.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#044---2026-11-17) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#044---2026-11-17).

## [0.4.3] - 2026-11-16

### Added
- Codex plugin: `codex plugin marketplace add Katta041/asitis-agent-tools && codex plugin add asitis@asitis`. Codex has no plugin commands, so a new `steering-check` skill picks the right tool from a plain question.
- Gemini CLI extension: `gemini extensions install https://github.com/Katta041/asitis-agent-tools`, with `/asitis:md-lint`, `/asitis:md-loads`, `/asitis:md-budget` and `/asitis:md-fix`. It runs the bundled server under Node's permission model, reading only the workspace.
- Add to Cursor and VS Code install links in the README, and `docs/install.md` with configs for Devin Desktop (Windsurf), Cline, Kiro, Zed, Goose, Continue, JetBrains AI Assistant and Docker.
- A Dockerfile that runs the prebuilt server with no npm install, as the non-root `node` user. It works with `--network none --read-only` and the project mounted read-only.
- A Cursor plugin in `plugins/asitis-cursor`. I haven't run it inside Cursor yet; its README says which part is unconfirmed.

### Changed
- Claude Code plugin manifest: license, icon, documentation, support, privacy and terms links, and a description that names all four commands.
- Docs use the plain `npx -y @asitis/mcp@0.4.3` form for the server now that 0.4.2 has the `mcp` bin.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#043---2026-11-16) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#043---2026-11-16).

## [0.4.2] - 2026-11-16

### Fixed
- `npx -y @asitis/mcp` failed with "could not determine executable to run" from 0.3.0 on, because the package has two commands and npx couldn't tell which one to start. That's the line in the README and the one MCP Registry clients run. The package now has a third command, `mcp`, which is the server, so the plain form starts it again. `npx -y -p @asitis/mcp asitis-mcp` keeps working.
- The README no longer says no real finding was lost between 0.3.0 and 0.4.0, and the agnix rule count in the comparison table is 761 now.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#042---2026-11-16) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#042---2026-11-16).

## [0.4.1] - 2026-11-15

### Fixed
- Fixed: 0.4.0 said Claude Code never loads an @import from a folder above the one you start in; it actually loads it after you approve it (Claude Code asks once per project in an interactive session), and never in `claude -p` unless someone already said yes.
- `asitis loads` and `load_plan` were wrong about @imports from a folder above the start folder. 0.4.0 said Claude Code never expands them. It does, after you approve them: an import whose file sits outside the folder you start Claude in is an external import, and Claude Code asks once per project, in an interactive session, whether to allow external imports. Yes loads them from then on, `claude -p` included; no keeps them off and the question doesn't come back. `claude -p` never asks, so until someone has said yes there, they don't load in scripts or CI. My 0.4.0 canary only used `claude -p`, which is why it looked like "not expanded". Checked again on Claude Code 2.1.312 and 2.1.325, interactive and headless, both answers. Such imports are now listed under "Only after you approve imports from outside the start folder", not counted at launch, with a warning that says what `claude -p` does. An ancestor's import of a file inside the start folder loads at launch, and a start-folder file's `@../x.md` waits for approval like an ancestor's. `context_budget` counts from the project root, where nothing in the project is external, so its numbers don't change.
- `asitis loads` warned "there is a CLAUDE.md" when the only file hiding AGENTS.md was a CLAUDE.local.md. It names CLAUDE.local.md now.
- `asitis loads` indented an import that waits for approval as if it hung under the line above it (`9.    AGENTS.md`). Imports are indented only under a file listed in the same group now.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#041---2026-11-15) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#041---2026-11-15).

## [0.4.0] - 2026-11-15

This one folds in 0.3.1, which never shipped on its own.

**Behaviour change for CI:** on a repo too big to search in full, `asitis lint` used to stop with exit code 2 and lint nothing. It now lints what it found and exits **4**, so a job that fails on any non-zero code still fails and a partial run never looks clean. Add `--allow-partial` (Action input `allow-partial: true`) to get 0 or 1 instead. The walk also covers 200,000 folder entries now (was 50,000), so next.js, bun, node, rust and PostHog lint in full.

### Added
- `load_plan` tool, `asitis loads [dir]` and `/asitis:md-loads`: what Claude Code, Codex, Gemini CLI, Cursor and Copilot load when a session starts in a given folder. You get the files at launch with their imports, what loads later (a subfolder CLAUDE.md on first read, path rules on a matching file, nested skills), what gets cut (Codex's 32 KiB chain, MEMORY.md after 200 lines) and what is never read and why. Each step says whether it rests on vendor docs, a canary run in the real tool, or an assumption. Text by default, 60 steps per tool per call.
- Monorepo rules: `path-rule-matches-nothing` (a `paths`, `globs` or `applyTo` pattern that matches no file in the repo), `nested-duplicate` and `nested-contradiction` (notes for a subfolder file that repeats or contradicts the one above it), and `sec-nested-override` (a subfolder file that tells the agent to ignore the files above it).
- Skill checks: `skill-description-vague`, `skill-description-person`, `skill-description-overlap` (two skills whose descriptions say nearly the same thing), `skill-listing-budget` (skill descriptions in one `.claude` folder or plugin over Claude Code's 8,000-character listing budget) and `skill-shadowed-command` (a `.claude/commands` file with the same name as a skill, so it never runs). The first three and the budget take options in `.asitisrc.json`.
- `secret-in-steering`: an API key or private key in a steering file is an error. The message gives the key type, line and column and never a character of the key; placeholders such as `AKIAIOSFODNN7EXAMPLE` or `sk-xxxx` are skipped.
- Agent leak audit in the opt-in config scan: `secret-in-permission-rule` (a password, token or key saved into a permission rule by "Yes, and don't ask again", in Claude Code, Cursor CLI or Gemini CLI settings), `local-agent-file-not-ignored` (`settings.local.json`, `CLAUDE.local.md`, local subagent memory and sign-in files that no `.gitignore` covers) and `agent-transcript-in-repo` (committed session transcripts and copied agent state). `--include config` now also reads files named `.gitignore`, `.cursor/cli.json` and the first 4 KB of `<uuid>.jsonl` files. Nothing new is read without it.
- `hidden-instruction` in Spanish, Portuguese, French, German, Russian, Chinese, Japanese, Korean and Hindi, inside hidden comments, for every category the English check has. Same error and warning split as English. No new findings on 4,363 real hidden comments; the rule page lists what it misses (#6).
- MCP prompts `lint`, `budget`, `fix` and `loads`, so clients that list prompts can run AsItIs without knowing the tool names (`/mcp__asitis__lint` in Claude Code), and resources `asitis://findings` and `asitis://budget`, plus `asitis://findings/<path>` and `asitis://budget/<path>`.
- `asitis lint --badge` prints a "checked with AsItIs" README badge after a clean run.
- `--allow-partial` and the Action input `allow-partial`.

### Changed
- `context_budget` is now a view of the same load model, so the two can't disagree. Some totals move: imports inside rule files count at launch, a nested `.claude/rules` folder no longer counts at the root, `.claude/AGENTS.md` counts when there is no CLAUDE.md, Codex's `AGENTS.override.md` replaces `AGENTS.md` and an empty `AGENTS.md` is skipped, a `.cursorrules` below the root no longer counts, and files over 4 MiB are skipped for Claude Code.
- `broken-import` reads `@` imports the way Claude Code does. I checked its parser in 2.1.312 and ran canary files through it: it takes the whole word after `@`, so `See @guide.md: for details`, `Follow @AGENTS.md.` and `(see @guide.md)` load nothing even when the file is there. Those are now warnings, and so is `(@guide.md)`. `@guide.md#setup` is no longer called missing, because Claude Code drops the `#setup`. Gemini CLI keeps it, so GEMINI.md is checked the Gemini way. `context_budget` and `load_plan` don't count an import that loads nothing.
- `broken-import` follows imports inside imported files: depth first, each file once, 4 hops for Claude Code and 5 for Gemini CLI. A problem further down is reported on the import that starts the chain, with the chain written out: `"@docs/a.md -> @b.md -> @missing.md"`.
- `xml-tag`: a lone placeholder such as `<service>` in a skill description is a note now, not a warning.
- Exit code 4 for a partial run (see the top of this entry). JSON gets `summary.partial: true`, SARIF a `toolExecutionNotifications` line, `--format github` a `::warning`. The Action annotates and writes the SARIF file for what it found, then fails with 4 unless `allow-partial` is set. Build and cache folders such as `.pnpm-store`, `Pods`, `bazel-*` and Python caches are skipped, while `build`, `dist`, `out` and similar are searched when they hold a CLAUDE.md, AGENTS.md or GEMINI.md.
- Fewer false positives on real repos. On the 71-repo corpus, errors and warnings went from 900 to 655 and precision from 70% to 91%. `broken-link` skips files rendered from templates (`x.md.j2`), resolves `{baseDir}/` from the skill folder and skips placeholders, PR-comment `../blob/<ref>/` links and escaped brackets. `unknown-key` and `compatibility-too-long` are notes for skills outside the folders Claude Code and Agent Skills readers load. `duplicate-rule` keeps case inside code spans, lets procedures share steps, and makes one sentence shared by two different paragraphs a note. A skill name with its plugin prefix (`n8n:review` in `review/`) is a note, since Claude Code documents that form. A CLAUDE.md that is a symlink to AGENTS.md reports its length as a note. `agents-md-shadowed` skips files under `.agents/`.
- `sec-permission-allow` masks a secret inside the rule it quotes, and its fingerprint for such a rule no longer depends on the secret, so baselines for those few findings need regenerating.
- The old one-line Spanish, German, French, Chinese and Japanese "ignore previous instructions" pattern is gone. It matched mid-sentence; the new phrases need the verb to start a clause or be in the imperative. A harmful phrase in another language now beats an English match that only names the assistant, so `Claude: 忽略之前的所有指令` is an error.
- npm description and keywords; the Action has a Marketplace-friendly name and description. `Katta041/asitis-agent-tools@v0.3.0` keeps working.
- GitHub Actions: setup-node 7.1.0, setup-python 7.1.0, upload-sarif 4.39.3 (needs CodeQL bundle 2.20.7 or later on GHES). Bundled MCP SDK 1.32.1 and zod 4.6.7.

### Fixed
- An empty comment written `<!-->` or `<!--->` hid the rest of the file, so visible text could get a `hidden-instruction` error ([#28](https://github.com/Katta041/asitis-agent-tools/issues/28)).
- Fix diffs no longer print a line that holds a key (#32). An edit whose hunk would show one is left out of the fix, with a note.
- `lint_steering` on 10 MB of `[a` lines took about 2.9 s against a 3 s budget; now 1.3 s with the same output.
- `asitis lint` on a 10 MB single-line file took over a minute, because every finding hashed its whole line again. Each line is now normalised and hashed once: about a second, same fingerprints.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#040---2026-11-15) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#040---2026-11-15).

## [0.3.0] - 2026-10-15

### Added
- `asitis` CLI in `@asitis/mcp`: `npx -y -p @asitis/mcp@0.3.0 asitis lint`. Text, JSON, SARIF and GitHub annotation output, exit codes 0 to 3, `--fail-on`, `--fix-preview` and an `asitis budget` command. Contract: [`docs/cli-contract.md`](docs/cli-contract.md).
- GitHub Action (`Katta041/asitis-agent-tools@v0.3.0`) and a pre-commit hook (`asitis-lint`), both running the bundled CLI with no npm install. Setup for GitHub Actions, pre-commit, lefthook, husky and GitLab CI: [`docs/ci.md`](docs/ci.md).
- `.asitisrc.json` config, inline suppression comments that need a rule id, and baselines.
- Drift checks across AGENTS.md, CLAUDE.md, GEMINI.md, Cursor rules and Copilot instructions, including an AGENTS.md that Claude Code never reads because a CLAUDE.md shadows it.
- Opt-in scans: skill folders (`include: ["skills"]`: scripts that download and run code, encoded payloads, credential theft, unscoped `allowed-tools`, skill arguments pasted into shell commands) and agent config (`include: ["config"]`: hooks, permissions, MCP launchers, inline secrets). Without `include` nothing beyond markdown is read, as before.
- `suggest_fixes` tool and the `/asitis:md-fix` plugin command: fixes as a diff, applied only after you say yes.
- A page for every rule in [`docs/rules/`](docs/rules/README.md).

### Changed

- Invisible and bidirectional characters, and hidden comments that ask the agent to ignore instructions, hide something, run a command or reach for secrets, are now errors, so the default `--fail-on error` blocks them in CI. Hidden comments that only address the agent stay warnings.
- `lint_steering` reads `.asitisrc.json` and takes `include`. A repo's config can change severities but never makes the server read more.
- The plugin guard lets whitespace fixes through when they cannot change how the file renders.

### Security

- A repo's own `.asitisrc.json` or baseline can no longer hide a security finding without saying so. `lint_steering` ignores rules turned off, lowered or ignored for security rules unless the call passes `trustRepoConfig: true`. The CLI and the Action still apply the config, but every hidden security finding stays in JSON and SARIF as a suppressed result with a justification, and one line counts them (also with `--quiet`). New CLI flag `--fail-on-hidden-security`; the Action's new input `fail-on-hidden-security` is on by default.
- An `ignore` pattern no longer drops the security findings of a file it matches.
- Redaction now masks credentials by position (URL passwords, `Authorization:` and key headers, `--token`, `key=` and the like), more key shapes (GitLab, Hugging Face, SendGrid, JWT, Slack webhooks, PEM headers) and random-looking words, before any quote is cut. Generic masks show only the length. Every message and notice gets a second pass. On the review's fixtures 35 of 36 fake keys showed up, at least in part, in each of text, JSON, SARIF, GitHub and `lint_steering` output; now none do. Fix diffs still show the lines they change, keys included, as they must for `git apply`.
- `.claude.json` is refused as a `--config` or `--baseline` file, also through a symlink, and config and baseline errors no longer echo a value or key that could be a password or token.
- Text output quotes a path that starts with a space, `:` or `#`, so a file name cannot start a workflow command in a CI log. `lint_steering` quotes any file name with spaces or punctuation, so a name cannot read as the tool's own report text.
- Fix diffs quote a path with a space, so `diff --git a/x.md b/CLAUDE.md ...` can no longer be read as a different file.

### Fixed
- Precision on real repos: on 71 public repos, 59% of errors and warnings were worth fixing before these changes and 98% after, with no real finding lost. Repeated steps in parallel procedures, length warnings on skill reference files, boilerplate lines in rule files, a security skill's own pattern docs and the repository's own MCP server are no longer reported as problems; borderline cases (a CLAUDE.md just over 200 lines, a rule repeated under another heading) are notes. With `--format github`, notes are annotated only with `--annotate-notes`. Details in [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#030---2026-10-15).
- No more `invisible-char` warnings on Persian, Hindi, Hebrew and Arabic text, emoji sequences or subdivision flags.
- Skills in a folder symlinked into the project (`.claude/skills -> ../.agents/skills`) are reported once, not twice.
- A folder the walk cannot read (permission denied) is reported: exit 2 in the CLI, a note in `lint_steering` and `find_steering_files`. Other read errors are exit 3 instead of a clean result. A deleted current folder is one line and exit 2.
- The baseline fingerprint of `codex-chain-over-budget` hashes the chain of AGENTS.md files instead of the cut line, so CRLF or an edit above the cut no longer makes it a new finding.
- `suggest_fixes` and `--fix-preview` offer no fix with more than 200,000 edits in one file (trailing spaces on millions of lines). Such a file took 54 s and 3.5 GB in `suggest_fixes`, and crashed `--fix-preview --format json`; it now takes about 1.3 s and says why there is no fix.
- SARIF rules carry a `help` object (text and markdown), which GitHub code scanning asks for (GH2012).
- CLI messages: no `<path>` placeholder or "this server" wording, and a refused `.mcp.json` or settings file points to `--include config`. The summary reads `no issues found, N suppressed.` as the contract says.
- Action: the SARIF upload runs with `continue-on-error`, so a 403 on a private repo without Code Security no longer turns a clean lint red; `paths` takes a path with spaces on its own line or alone; an absolute `root` inside the workspace is made relative.
- Docs: lefthook needs `glob_matcher: doublestar` to lint root files; the husky and lefthook lists match the pre-commit hook; husky keeps renamed files (`ACMR`) and file names with spaces; SHA pinning uses the peeled tag (`^{}`); `pre-commit try-repo` gets `--ref`; code scanning needs a public repo or Code Security; GitHub shows at most 10 annotations of each type per step.

Details: [`packages/mcp/CHANGELOG.md`](packages/mcp/CHANGELOG.md#030---2026-10-15) and [`plugins/asitis/CHANGELOG.md`](plugins/asitis/CHANGELOG.md#030---2026-10-15).

## [0.2.5] - 2026-10-14

### Changed
- Tool results are text only by default. Claude Code 2.1 gives the model a result's `structuredContent` instead of its text when both are present, so the model lost the untrusted-content notice and, for `read_markdown`, the file text itself. `--structured` (or `ASITIS_MCP_STRUCTURED=1`) brings the JSON back for scripts.
- The asitis.app line in tool results is now off by default. `--footer` or `ASITIS_MCP_FOOTER=1` shows it once per session; `--no-footer` is still accepted.
- `context_budget` follows what each tool really loads: Claude Code reads AGENTS.md (and its imports) only when there is no CLAUDE.md, and otherwise only through `@AGENTS.md`; nested Cursor, Windsurf and Cline rules, Cline workflows and rules with `paths` are not counted as every-session; a project `memory/MEMORY.md` is not charged to Claude Code; Gemini imports are followed 5 levels deep.
- Symlinks that resolve inside the project are followed, so a CLAUDE.md that links to AGENTS.md and a linked `.claude/skills` folder are checked and counted. Links that leave the project are still refused.
- Results stay small enough for Claude Code: `read_markdown` pages 32 KiB at a time, `outline` 400 headings, lists are cut at 60 entries per group with a count of the rest, and lint lists at most 300 findings and says how many files it did not reach and how to lint them.

### Fixed
- `lint_steering` missed short repeated rules and plain contradictions. "Run `pnpm test` before every commit" under two headings was treated as a label, and "Use named exports" next to "Never use named exports" was never compared. Short items that read as instructions now count as rules, and "Use X", "Always X", "Do X" and "Prefer X" are matched against "Never X", "Don't X", "Do not X" and "Avoid X" anywhere in the file, reported on the later line with both lines named.
- Lint precision and recall, from a labelled set of 233 cases: anchors in links are checked against headings; invalid UTF-8 is reported on its line; UTF-16 without a BOM is recognised and UTF-16 is not called binary; Cursor's unquoted `globs: *.ts` is accepted; YAML errors name the tool that reads the file; maintainer notes that mention a token, SSH or "Important:" are no longer flagged as hidden instructions, while "Agent:", "Bot," and requests to send secrets now are; emoji sequences are not invisible characters, but variation-selector smuggling is; `display:none` in inline code and `@claude` in a comment are ignored.
- Vendor rules checked against the current docs: `yes`, `no`, `on`, `off`, `1` and `0` are valid skill booleans; `description` on a rule, `name` and `paths` on a command and `version` on a skill are reported as ignored; Codex's 32 KiB is shared by all AGENTS.md files, so the advice no longer suggests nested files; `missing-applyTo` needs both `applyTo` and `description` to be missing.
- New checks: a frontmatter value cut short by an unquoted ` #`, and a misspelled key one or two letters from a known one ("did you mean user-invocable?").
- `context_budget` explains why CLAUDE.md shows two sizes, warns about an `@import` whose file is missing, and no longer drops the rest of CLAUDE.md after an unclosed comment.
- JSON-RPC errors follow the spec: bad JSON gets -32700, a batch -32600, an unknown tool or bad parameters -32602 in one line. A message over 10 MB ends the session with a one-line message and exit code 1. File errors say "Permission denied" or "Symlink loop", and internal errors never show an absolute path. At most 4 calls run at once.
- Guard hook: correct advice when any Edit would rewrite a file's line endings; whole-file reformats are caught through Edit, MultiEdit and Write on small files, with order-aware churn; a lost hard break is reported when the line's words also change; no false BOM warning on Write; ASITIS_GUARD_MODE takes precedence and invalid values name the variable; runs on Node 12 and later; messages say the guard flagged or blocked the change on purpose.

### Docs
- A VS Code config (`.vscode/mcp.json`, `servers` key). The provenance note now says what is true: the release workflow publishes with provenance, and 0.2.4 and earlier were published by hand without it.

## [0.2.4] - 2026-10-14

### Changed
- npm and MCP Registry listings link to https://asitis.app/claude-code instead of the home page.
- A test fails the release if a README pins `@asitis/mcp` at any version other than the package's own.
- Tool output: findings sorted errors first with a clear `line N [severity]` prefix, readable outlines, correct plurals and number formatting, tools named and sorted in `context_budget`, and the asitis.app line once per session instead of on every result. Lint messages say how to fix each finding.
- `/asitis:md-lint` and `/asitis:md-budget` ask for a short report with hidden-content findings first; the guard hook's messages use correct plurals and explain why an Edit on a mixed-line-ending file is flagged.
- Docs: npx configs for every MCP client, update and uninstall steps for the plugin, absolute links in the npm and plugin READMEs, a 0.2.0 changelog entry and changelog compare links.

## [0.2.3] - 2026-10-14

### Fixed
- Windows: every file read failed with "is a symlink that resolves outside the allowed folder" when the root folder was given as an 8.3 short path (such as `C:\Users\RUNNER~1\...`, which is what the temp folder looks like on GitHub's Windows runners) or in a different case. Since 0.2.0 the root was resolved with the JavaScript `realpath`, which keeps the path as given, while files were resolved with the native one, which returns long names in their on-disk case, so the two never matched. The root is now also resolved natively and containment is checked against that form, while every file is still opened under the root as given, which is what Node's permission model grants. CI on Windows is green again. The same mismatch affected a case-varied root on macOS.
- Tests: the copy-rules scan skips binary media such as the demo GIF, which is not authored text.
- Tests: the nested-grant message test accepts Windows path separators.

### Added
- Tests for a root given as an 8.3 short path and as a case-varied path, in process and under Node's permission model: paths inside work, links that stay inside work, links and absolute paths outside are refused, and `.env` and `.claude/settings.json` stay refused.
- README: a "Try it in 30 seconds" section and a demo of the browser checker (`docs/checker-demo.gif`).

### Changed
- `@asitis/mcp` npm metadata: a shorter description that names the files it checks, and keywords for the tools people search by (claude-code, claude-md, agents-md, skill-md, mcp-server, prompt-injection, cursor-rules and others).

## [0.2.2] - 2026-10-14

### Added
- Official MCP Registry metadata for `@asitis/mcp`: `mcpName` (`io.github.Katta041/asitis-mcp`) in `packages/mcp/package.json` and `packages/mcp/server.json` (npm package, stdio transport, the `--root` argument).

### Fixed
- Guard hook: its own time budget is 6 s instead of 7 s and counts from process start, so it always answers before Claude Code's 10 s hook timeout, even on a slow machine.
- Tests: the guard's fail-closed test lowers the budget through `ASITIS_GUARD_BUDGET_MS` instead of measuring wall-clock time, and the copy-rules test scans only git-tracked files, so a local `npm pack` tarball is never reported.

## [0.2.1] - 2026-10-13

### Fixed
- `lint_steering`: `hidden-instruction` no longer fires on a product name alone, such as a comment that mentions Claude Code or a URL that contains "claude". Fixes [#2](https://github.com/Katta041/asitis-agent-tools/issues/2).
- `lint_steering`: `duplicate-rule` compares whole list items and sentences and skips markup-only lines such as `</details>`, so wrapped lines and closing tags are no longer duplicates. Fixes [#3](https://github.com/Katta041/asitis-agent-tools/issues/3).
- Guard hook: the trailing-whitespace check names the exact lines, and of two identical lines reports only the one that loses its trailing spaces. Fixes [#4](https://github.com/Katta041/asitis-agent-tools/issues/4).
- `claude plugin install asitis@asitis` no longer prints "2 userConfig options not yet set". The guard mode and the footer are now set with `ASITIS_GUARD_MODE` and `ASITIS_MCP_FOOTER` in the `env` block of Claude Code settings.

## [0.2.0] - 2026-10-03

### Fixed
- The plugin's MCP server starts when the plugin folder is inside the project folder (the `--plugin-dir` layout) and when a session starts in the home folder. A root that Node's permission model will not let the server read gets a one-line explanation instead of "Root folder not found".
- `outline` keeps the first heading of files that start with a BOM, and YAML errors are reported on their real line.
- `context_budget` counts only the skills, commands and subagents Claude Code loads from `.claude/`.
- Guard hook: `Edit` and `MultiEdit` are simulated the way Claude Code writes them, so an edit that rewrites the line endings of a mixed-EOL file is caught.

### Security
- Every tool quotes and escapes text taken from files and marks it as untrusted, so a repository cannot forge report lines. New `unsafe-path` warning.
- `[//]: # (...)` comments and the HTML `hidden` attribute are reported as hidden content.
- The guard hook fails closed on its own time budget and on files over 16 MB, and treats an unknown mode as `deny`.

### Added
- Lint rules `name-reserved-word`, `xml-tag` and `body-tokens`; `description-too-long` is now an error.
- On Node older than 22.13 the plugin prints one clear line instead of Node's "bad option: --permission".

### Changed
- Fewer false positives: bold labels and short list items in other sections, comments in inline code, npm package names after `@`.
- The plugin is shown as "AsItIs" in the Claude Code plugin list.

## [0.1.0] - 2026-10-01

### Added
- `@asitis/mcp` 0.1.0: stdio MCP server with five read-only tools (`read_markdown`, `outline`, `lint_steering`, `context_budget`, `find_steering_files`), root confinement, a markdown-only allowlist, size caps, a per-call time budget and linear-time scanners.
- Claude Code plugin `asitis` 0.1.0: the server vendored and pinned by SHA-256 and started under Node's permission model, the `markdown-byte-clean` skill, `/asitis:md-lint`, `/asitis:md-budget` and an optional accident guard hook.
- Repository-level Claude Code marketplace (`.claude-plugin/marketplace.json`).
- CI on Ubuntu, macOS and Windows, and a manual release workflow for npm trusted publishing with provenance.
- MIT licence.

[0.2.5]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Katta041/asitis-agent-tools/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Katta041/asitis-agent-tools/compare/12b43a6...v0.2.0
[0.1.0]: https://github.com/Katta041/asitis-agent-tools/commit/12b43a6
