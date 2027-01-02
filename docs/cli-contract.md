# asitis CLI contract (0.6.0)

This is the fixed contract for the `asitis` command, its output formats and the code seams behind them. The CLI (WP1), the GitHub Action and pre-commit hook (WP3), config and baseline (WP2) and fixes (WP7) build against it. If something here is wrong or missing, ask the WP0 owner to change this file; do not work around it in a track.

Types named here live in `packages/mcp/src/findings.ts` and `packages/mcp/src/project.ts`.

## Binary

- A second bin, `asitis`, in `@asitis/mcp`: `"bin": { "asitis-mcp": "dist/asitis-mcp.mjs", "asitis": "dist/asitis.mjs" }`.
- Entry: `packages/mcp/src/cli/asitis.ts`. Built by `scripts/build.mjs` as a second bundle, `dist/asitis.mjs`, with the same banner, target and minify settings as the server bundle.
- Copies, each pinned by SHA-256 in a `VERSION` file next to it: `plugins/asitis/server/asitis.mjs` and `action/asitis.mjs`. `npm run sync-plugin` writes all three; CI checks all three pins.
- Run without installing: `npx -y asitis@0.6.0 lint`.
- `asitis-mcp` does not get a `lint` subcommand. It treats positionals as root folders and that stays.
- The bundle follows the server's rules: no write, exec or network code, no `child_process`, `net`, `http`, `https`, `http2`, `dns`, `tls`, `dgram`, `worker_threads` or `cluster`. It may import the Node modules the server bundle already imports (`node:fs`, `node:path`, `node:crypto`, `node:os`, `node:util`, `node:process`) and nothing else. Output goes to stdout and stderr only; files come from shell redirects.

### `@asitis/cli` (planned; not shipped as of 0.6.0)

A thin package so `npm search` finds the linter under its own name:

- `packages/cli/package.json`: `"name": "@asitis/cli"`, `"bin": { "asitis": "bin/asitis.mjs" }`, one dependency, `"@asitis/mcp": "<exact version>"`, no install scripts.
- `bin/asitis.mjs` is two lines: a shebang and `import "@asitis/mcp/dist/asitis.mjs";`. `@asitis/mcp` has no `exports` field, so the deep import resolves. If one is ever added, it must export `./dist/asitis.mjs`.
- Versions move together with `@asitis/mcp`; the version test covers both.

## Usage

```
asitis lint [paths...] [--root <dir>] [--format text|json|sarif|github]
            [--fail-on error|warning|note|never] [--config <file>]
            [--baseline <file>] [--write-baseline] [--include <list>]
            [--fix-preview[=safe]] [--max-files <n>] [--max-file-mb <n>] [--quiet]
            [--annotate-notes] [--notes]
            [--fail-on-hidden-security] [--badge] [--allow-partial]
asitis budget [file] [--root <dir>] [--format text|json] [--max-file-mb <n>]
asitis budget --base <ref> [--head <ref>] [--if-contains <sha>] [--root <dir>] [--format text|json|md] [--max-file-mb <n>]
asitis loads [dir] [--root <dir>] [--tool <list>] [--all] [--format text|json] [--max-file-mb <n>]
asitis why <file> [--from <dir>] [--root <dir>] [--tool <list>] [--format text|json] [--max-file-mb <n>]
asitis sends [dir] [--home] [--json | --md | --format text|json|md] [--all]
             [--fail-on high|medium|info|never] [--allow-partial]
asitis --version
asitis --help
asitis lint --help | asitis budget --help | asitis loads --help | asitis why --help | asitis sends --help
```

| Flag | Default | Meaning |
|---|---|---|
| `paths...` | none | Files to lint. Relative paths resolve against the current folder and must be inside the root. With no paths, every steering file under the root is linted (up to `CAPS.walkMaxFiles`, 1,000, and `CAPS.walkMaxEntries`, 200,000 folder entries). Pre-commit passes the changed files here. |
| `--root <dir>` | current folder | The one folder the CLI may read. Same confinement as the server: symlinks out of it, `.env*`, `.git`, `node_modules` and (unless `--include config`) settings files are refused. Home folder and filesystem root are refused unless `--allow-broad-root` is given. Only one `--root`. |
| `--format` | `text` | Output format, below. |
| `--fail-on` | `error` | Lowest severity that makes the exit code 1. `never` always exits 0 when the run itself worked. |
| `--config <file>` | `<root>/.asitisrc.json` if present | Config file. Must be inside the root. A missing default file is fine; a missing `--config` file is exit 2. |
| `--baseline <file>` | none | Findings whose fingerprint is listed are marked suppressed (`kind: "external"`). Must be inside the root. |
| `--write-baseline` | off | Print a baseline for the current findings instead of the report. Needs `--format json`; any other format is exit 2. |
| `--include <list>` | none | Comma-separated opt-in scans: `skills`, `config` (also turns on `dead-command`), `config-local` (implies `config`). Unknown values are exit 2. Merged with `include` from the config file. |
| `--fix-preview[=safe]` | off | Attach fixes. With `text` it prints one combined unified diff that `git apply` accepts, and nothing else. With `json` each fixable finding gets `fix`; with `sarif` results get `fixes[]`; with `github` it is ignored. `=safe` limits fixes to safe ones. There is no flag that writes. |
| `--max-files <n>` | 1,000 | Most steering files linted when walking the root, 1 to 1,000 (`CAPS.walkMaxFiles`). A walk that finds more lints the first `n` and exits 4 (see Exit codes). |
| `--max-file-mb <n>` | 16 | Largest markdown file analysed, 1 to 64. |
| `--quiet` | off | `text` and `github` only: no summary line, no notices. Findings are still printed, and so is the line about security findings hidden by the config or baseline. |
| `--annotate-notes` | off | `github` only (any other format is exit 2): also annotate findings of severity note. Without it only errors and warnings become annotations; notes still count in the summary line, and one more line says how many were left out. |
| `--notes` | off | `text` only (any other format, or `--fix-preview`, is exit 2): list every note in a terminal too. See Text format. |
| `--fail-on-hidden-security` | off | Exit 1 when `.asitisrc.json` (rules off, a lower severity, `ignore`) or the baseline hid or lowered at least one security finding. The Action turns it on by default. |
| `--badge` | off | `text` only (any other format, `--fix-preview` or `--write-baseline` is exit 2). After a run with no unsuppressed error or warning, no hidden security finding and exit code 0, prints a "checked with AsItIs" README badge in Markdown after the summary. Otherwise prints one line on stderr saying why there is no badge yet. Does not change the exit code. |
| `--allow-broad-root` | off | As in `asitis-mcp`. |
| `--allow-partial` | off | A walk cut by the file, entry or time limit exits 0 or 1 as usual instead of 4. The line that says the run was partial is still printed. |

`ASITIS_DEBUG=1` adds a stack trace to exit code 3. No other environment variable changes behaviour.

Unknown flags, a flag without its value, a bad enum value and a bad number are all exit 2.

## Exit codes

| Code | When | Output |
|---|---|---|
| 0 | The run worked and no unsuppressed finding is at or above `--fail-on`. | The report. |
| 1 | The run worked and at least one unsuppressed finding is at or above `--fail-on`. | The report. |
| 2 | Something the user can fix: an unknown flag or value, a path that does not exist or is outside the root or refused, an unreadable or invalid config or baseline, Node older than 22.13, or a lint cut short by the 5-minute time limit. | One line on stderr, starting `asitis: `, no stack trace. Nothing on stdout. |
| 3 | A bug in asitis. | One line on stderr: `asitis: internal error in asitis <version>: <message without absolute paths>. Please report it at https://github.com/Katta041/asitis-agent-tools/issues`. Stack only with `ASITIS_DEBUG=1`. |
| 4 | Partial run: the walk of the root stopped at the file, entry or time limit (0.4.0). The steering files it found were linted. Not used with `--allow-partial`. | The report, as for 0 and 1, with `summary.partial: true` in JSON, plus one line that says how many files were linted and how to lint the rest. |

Precedence: 3 over 2 over 4 over 1 over 0.

Examples of exit 2 lines:

```
asitis: .asitisrc.json line 3: unknown key "rulez" (did you mean "rules"?)
asitis: docs/missing.md: file not found
asitis: --fail-on must be error, warning, note or never, not "warn"
asitis: Node 22.13 or later is needed (this is 20.11.0)
```

In code: `UserError` (from `paths.ts`) becomes exit 2 with its message; any other exception becomes exit 3. A file that was found by the walk but could not be read is a line on stderr (`asitis: <path>: not linted (<reason>)`) and does not change the exit code. A path the user named that cannot be read is exit 2.

The CLI runs with a deadline of 5 minutes (`new Deadline(300_000)`). If `project.timedOut` is true, the exit code is 2 with the "stopped at the time limit" line.

A walk cut by the file, entry or time limit is a partial run (0.4.0; before that it was exit 2 with nothing on stdout, so a big monorepo got no results at all). The files the walk found are linted and reported as usual, and the exit code is 4, so a partial lint never looks like a clean one and a CI job that fails on any non-zero code still fails. The line that explains it is printed in every format and with `--quiet`: after the summary for `text`, as `::warning title=asitis: partial run::` for `github`, on stderr and in `toolExecutionNotifications` for `json` and `sarif`:

```
Found more than 1,000 steering files, so only the first 1,000 were linted. To lint the rest, run asitis lint --root on a subfolder or pass the files as paths. Exit code 4 marks a partial run; add --allow-partial to exit 0 or 1 as usual.
```

`--allow-partial` keeps the usual 0 or 1 for a run that is known to be big. Dependency, build and cache folders (`node_modules`, `dist`, `target`, `.venv`, `Pods`, `bazel-out` and the rest of `SKIP_DIRS` in `discover.ts`) are never searched, which keeps most monorepos (next.js, bun, node, rust, posthog) under the limits.

The depth limit is the exception. Folders more than `CAPS.walkMaxDepth` levels deep are skipped the same way on every run (big monorepos such as next.js and vscode always reach it), so a walk cut only by depth is a notice, not exit 2: `Folders more than N levels deep were not searched; pass their files as paths to lint them.` The CLI decides this from `project.cut` (`{ depth, size, time }`), never by matching the text of `walkNote`.

## Code path

```ts
const sandbox = await Sandbox.create([root], { allowBroadRoot, maxFileBytes });
const project = await lintProject(sandbox, {
  targets,                    // [] for the whole folder
  include,                    // from --include
  configInclude: true,        // CLI only: include and extends from .asitisrc.json apply
  deadline: new Deadline(300_000),
  maxFiles,                   // --max-files, default CAPS.walkMaxFiles
  configPath, baselinePath,   // only when given
});
if (fixPreview && format !== "text") attachFixes(project, safety);  // fix.ts, before findings()
const findings = project.findings();          // sorted, fingerprinted, computed once
const report = buildReport(rootAsGiven, project.results.length, findings);
```

For `--fix-preview` with `text`, print `fixPreview(project, safety)` from `fix.ts` instead of the report.

`configInclude: true` is what makes `include` and `extends: strict` in `.asitisrc.json` widen what the CLI reads. The MCP server never passes it: there a repo's config can change severities and turn rules off, but it cannot make the server read skill scripts or settings files. If the config asks for a scan the call did not, `lint_steering` says so in a note (`.asitisrc.json asks for the config scan; pass include to lint_steering to run it.`) and reads nothing extra.

## Budget

`asitis budget [file]` prints what each agent loads at the start of every session, the same report as the MCP `context_budget` tool: per agent (Claude Code, Codex, Gemini CLI, Cursor, Copilot, and Kiro when the project has `.kiro/steering/`) a total and one line per file, largest agent first. With a file, it counts that file and its imports only. `--format json` prints the structured report, with `truncated` (0.4.18) when the walk or its links were cut short. Token counts are local estimates. It exits 0 when the count ran, and 2 for the usual user errors; it has no `--fail-on`. A walk cut short prints the reason on stderr (`asitis: <reason>; the totals above may be low`).

`asitis budget --base <ref>` compares that count between a commit and the working tree, or a second commit with `--head <ref>`. `<ref>` is a branch, tag, remote branch (`origin/main`), `HEAD`, `FETCH_HEAD`, a full or short SHA, each with optional `~N` and `^N` steps, or `A...B` for the merge base of two commits (`main...` means `main...HEAD`); ranges (`a..b`) are refused. The commit is read from the `.git` folder at or above the root: loose objects, pack files and their deltas, refs and `packed-refs`, linked worktrees, submodules and alternates inside the same repository. Every read stays inside that git folder and is size-capped; see SECURITY.md. Nothing is checked out, no `git` binary runs and nothing is fetched. It prints, per agent, the tokens before and after; per subfolder whose steering files changed, what a session started there loads when that differs from the folder above; and per file, what changed (`modified`, `added`, `deleted`, `renamed`, and whether it loads through an `@import`). `--format json` has the same data with `schemaVersion: 1` and a `changed` flag; `--format md` is the table the GitHub Action puts in the job summary and pull request comment, with every file name in a code span so a name cannot add links, mentions or HTML. When the working copy has CRLF line endings and the file as committed at HEAD has none, the base is read with CRLF too, so a Windows checkout does not show every file as changed; a commit that really changes line endings still shows. With `--if-contains <sha>` (a full SHA) the comparison runs only when HEAD, or `--head`, is that commit or descends from it; otherwise it prints one line, or `{"schemaVersion": 1, "tool": {...}, "compared": false, "missingCommit": "<sha>"}` with `--format json`, and exits 0. The Action uses it to tell whether a pull request is checked out. Exit codes: 0 when the comparison ran or `--if-contains` skipped it, 2 for a missing repository, an unknown ref, a shallow clone without the base (the message says to set `fetch-depth: 0`), a partial clone without the files (also when it is shallow: the message is about `--filter`), a SHA-256 or reftable repository given a branch name, a damaged object store (the message says to run `git fsck`), a `.git` file that points outside the project, and the usual flag mistakes.

`asitis loads [dir]` prints what each agent loads when a session starts in `dir` (default: the root). In text it is a summary: per agent, the totals, the three largest files that load at launch and up to two warnings, then a line that home folder files and settings are not counted and the command that lists everything. With `--all` (every agent) or `--tool` it is the full report, the same as the MCP `load_plan` tool gives but without its paging: per agent, the files that load at launch with their imports, the files that load later and when, what is cut, what is never read and why, and totals. `dir` is relative to the current folder and must be inside the root; pass the repository root with `--root` so files above `dir` count. `--tool` takes a comma-separated list of claude-code, codex, gemini-cli, cursor, copilot and kiro. With no `--tool` it shows the first five, and kiro as well when the project has `.kiro/steering/`. `--format json` prints the structured report with `schemaVersion: 1`, whichever agents are asked for; `--all` with it is exit 2, since it changes nothing there. "Tested in Claude Code on a test project" in the text is about the loading rules asitis applies, not about the repo it was run on. It exits 0 when it ran and 2 for the usual user errors (folder not found, not a folder, outside the root, unknown tool). When the root has no `.git` entry it says so on stderr, since files above the root may be missing. A folder linked from two places (`.claude/skills` and `.agents/skills` both pointing at `../skills`) counts for each agent that reads one of the links, and a file counts once per agent however many links lead to it. Codex is the exception: it loads a linked `AGENTS.md` once per folder it finds it in, so each one counts. For Codex the counted files are the ones that load on any disk with the project not trusted. When a disk that ignores case (`agents.md`) or the project's own `.codex/config.toml` changes the list, the JSON has an `alternatives` array beside `steps`: `if` is `["ignore-case"]`, `["trusted"]` or both, `maxBytes` the budget, and `files` the paths in load order with the bytes that load. `bytes` is `null` for a file that is a link asitis doesn't open (to a file outside the root, or one that isn't markdown): Codex loads it, and asitis can't say how much. A case that isn't there changes nothing. What a trusted project's config does to one counted file is in that array too (compare its `bytes` there with the step's), and `why` says it in words. Each real file is read once whatever the number of links. A second link to a folder is followed only when it is, or sits in, a folder an agent reads (`.claude/skills`, not `.claude/old`). Past 10,000 such files or 50,000 entries the text says `Truncated`, `truncated` is `true` in the JSON, and nothing is listed as not loaded unless it is a CLAUDE.md, AGENTS.md or GEMINI.md. Links out of the root, dangling links and loops are not followed. The commands under the summary repeat your `dir` and `--root` only when they are relative and made of letters, digits and `. _ / @ + -`; otherwise the line says which option to add, since quoting differs between sh, PowerShell and cmd. The same goes for every command asitis prints.

`asitis why <file>` (0.5.0) answers for one file: does each agent load it in a session started in `--from <dir>` (default: the root), when, and if not, what stops it. One line per agent, with one of six answers. `Yes`: when the session starts, with how much when the file is cut. `Later`: during the session, and the line says when. `Depends`: on a setting, an approval, a choice or a disk that ignores case, and the line names it. `Not now`: it waits for files matching a pattern, and none does. `No`: only with evidence, which is an entry the load model skips with a reason, the vendor's docs or source, or a run of the real tool. `Can't tell`: everything else; a file the model has no entry for lands here, not under `No`. So does a rule whose patterns are more than one run works out, and frontmatter whose YAML the runs don't settle. Answers that rest on neither docs nor a test end in `(assumed)`. The Copilot answers are Copilot CLI's (see the next paragraph); VS Code's older Local harness is named only where it changes the answer. The Gemini CLI answers say "once you trust the folder", because it loads no project file before that. Where a vendor's list of what it reads is complete and this file isn't on it, the answer is `No` and gives the list. A Gemini CLI command (`.gemini/commands/**/*.toml`) gets a line for Gemini CLI only, from its path; asitis doesn't open it. When the root is a folder inside a bigger Git repository, a note says so, and an AGENTS.md that would be `Yes` for Claude Code is `Depends`, since a CLAUDE.md above could switch it off.

Copilot is one row for three products. The answers in `why`, `loads` and `budget` were tested against Copilot CLI 1.0.129 (headless `-p`, macOS, a stand-in model on localhost) on 31 December 2026: 134 hand-written cases and 1,000 generated repos. VS Code and the cloud agent share its runtime by their docs, but they weren't tested. Where their docs say something else, and only there, the file gets a second answer: a `.github/instructions` file with no `applyTo` (Copilot CLI sends it whole at launch; VS Code's reference says there is no default pattern), a pattern with no slash such as `*.py` when that changes which files match (Copilot CLI matches the name at any depth; GitHub's and VS Code's tables say the root folder only), and frontmatter that isn't valid YAML but whose `applyTo` Copilot CLI still reads. In text, `why` then prints a `Copilot CLI` row and a `VS Code, cloud agent` row, and `loads` puts one indented line under the step. In JSON nothing existing changes meaning: the `copilot` entry of `why` gains `surface: "cli"` and `otherSurfaces: [{ surfaces, answer, detail, basis, source, matches? }]`, and a step of `loads` gains the same two keys with the same fields. Both are absent when there is one answer. A Copilot entry with no `surface` key is Copilot CLI's answer too: the key only appears where another product's answer is listed beside it. These two keys are about another product's answer for one file. `alternatives` on a Codex entry of `loads` is a different thing and keeps its own shape: the whole list of files that load under another condition (a disk that ignores case, a trusted project), with the bytes of each. The Copilot total in `budget` is the CLI's: it counts files with no `applyTo`, files whose only pattern is `**`, `**/*` or `*`, and a table with one row per path-scoped file that the CLI puts in every session (counted with the path inside the project, where the CLI writes the full path). In Copilot CLI only the agent opening a file with its view tool loads a later file; an edit, a search or a shell `cat` doesn't. Not covered: interactive mode, Linux, `~/.copilot`, and the skill and agent lists the CLI also sends at launch.

It's built on the same plans as `asitis loads`, plus what's known about skill folders, where Claude Code runs and the other tools' docs say how each one treats the folder, the name and the frontmatter. For a file in a subfolder it adds the agents whose answer changes when the session starts there. `Fix:` appears only when the cause is known and following it is safe; nothing is ever edited. When a fix would load the same text twice, or put a skill in front of an agent that ignores what keeps it in check (`disable-model-invocation` or `context: fork` in Codex), there's a note with the reason instead. For a skill it suggests a symlink, never a copy, and says so when Git ignores the folder. It doesn't suggest a CLAUDE.md inside a submodule, vendored code, a template, an example or a fixture, or moving a nested skill whose text has a `../` path or that holds files asitis doesn't read here, such as scripts. A rule whose pattern matches no file says so on the first line. A file agents don't look for (a README, code) gets one sentence, with the file that imports it if there is one. When a CLAUDE.md, CLAUDE.local.md or `.claude/CLAUDE.md` is a link to a file asitis doesn't open (not markdown, or outside the root), the AGENTS.md files it covers are `Depends`, and a file nothing else imports is said to be one the linked file could import.

`<file>` and `--from` are relative to the current folder and must be inside the root. `--tool` takes the same list as `loads`. `--format json` prints `schemaVersion: 1` with `file`, `from`, `agents` (each with `tool`, `answer` as `yes`, `later`, `not-now`, `depends`, `no` or `unknown`, `detail`, `basis`, `source`, and `patterns` and `matches` for a pattern), `ownFolder` in the same shape or null, `headline`, `problems`, `fix`, `notes` and `truncated`. It exits 0 whenever it answered, whatever the answer, and 2 for a file that isn't there (with up to three close names), a folder, a link out of the root or a wrong flag. The MCP `load_plan` tool gives the same answer with its `file` input. `asitis loads <a file>` is still exit 2 and now names this command.

## Sends

`asitis sends [dir]` lists every outside host the agent setup in `dir` (default: the current folder, which becomes the root) can send data to, the same scan as the MCP `sends` tool; [`sends.md`](sends.md) has what it reads and the levels. `--root <dir>` works as another way to give the folder; giving both is exit 2. `--home` scans your own agent config instead, from `HOME` (or `USERPROFILE`) in the environment; it can't be combined with a folder. Output is text by default, `--json` (or `--format json`, with `schemaVersion: 1`) or `--md` (a markdown table); two of them at once is exit 2. `--all` lists plain downloads and every finding per host. Exit codes are the same as `lint`: 0, or 1 when a finding is at or above `--fail-on` (`high`, `medium`, `info` or `never`, default `never`); 2 for user errors (folder not found, not a folder, home folder or filesystem root without `--allow-broad-root`, a lint-only flag); 3 for a bug; 4 when the walk stopped at 60,000 files or the time limit, with one line on stderr, unless `--allow-partial`. The lint-only flags (`--include`, `--config`, `--baseline`, `--fix-preview` and the rest) are exit 2 here, and `--json`, `--md`, `--all` and `--home` are exit 2 on the other commands.

`project.notes` are one-line notices (for example an `include` value that is not available yet). Print them to stderr for `json` and `sarif`, after the summary for `text`, and as `::notice::` lines for `github`.

## Findings

```ts
interface Finding {
  ruleId: string;
  severity: "error" | "warning" | "note";
  category: "format" | "budget" | "security" | "drift" | "config";
  path: string;        // root-relative, POSIX separators
  line: number;        // 1-based
  column: number;      // 1-based, UTF-16 code units
  endLine: number;
  endColumn: number;   // exclusive, as in SARIF
  message: string;     // plain text, may quote file content (already escaped and redacted)
  fingerprint?: string; // always set by lintProject
  suppressed?: { kind: "inSource" | "external"; justification?: string };
  fix?: { safety: "safe" | "review"; diff: string; edits: Array<{ startByte: number; endByte: number; replacement: string }> };
}
```

- Most rules report a line, not a span. Then `column` is 1 and `endColumn` is the line length plus 1, so the region is the whole line.
- Order: path, line, column, severity (error, warning, note), rule id. `compareFindings` in `findings.ts`.
- Internally `lint.ts` uses `info`. The CLI formats (text, json, sarif, github) say `note`. The MCP `lint_steering` tool's structured output (`--structured`) keeps `info`, as it did in 0.2.x, so existing callers keep working; its text output says `note`.

### Fingerprints

`sha256(ruleId + "\0" + path + "\0" + normalisedLineText + "\0" + occurrence)`, hex.

- `normalisedLineText`: the text of `line` with CR and LF removed, whitespace runs collapsed to one space, ends trimmed (`normaliseLineText`). Identical under CRLF and LF, and stable when lines are inserted above.
- `occurrence`: 0 for the first finding of that rule on that exact normalised text in that file, 1 for the next. A new copy of a baselined line therefore gets a new fingerprint and still fires.
- SARIF key: `partialFingerprints["asitis/v1"]`. If the recipe ever changes, the key becomes `asitis/v2`.

## Text format

```
CLAUDE.md:12:1 warning duplicate-rule Same rule as line 4: "Run the tests". Duplicates cost context ...
.claude/skills/x/SKILL.md:1:1 error missing-name name is required by the Agent Skills spec ...

Linted 12 files: 1 error, 3 warnings, 2 notes, 4 suppressed.
```

- One line per unsuppressed finding: `path:line:col severity rule-id message`. Control and bidi characters in path and message are escaped with `esc()` from `escape.js`, so one finding is always one line.
- Errors come first, then warnings, then notes; each group is in path and line order (0.4.18; before that the whole list was in path order, as JSON and SARIF still are).
- When stdout is a terminal and there are more than 10 notes below errors or warnings, one line stands in for them (0.4.18; notes from security rules are always listed and don't count towards the 10): `89 notes not listed: 15 length, 13 body-tokens, 13 xml-tag, 11 broken-link and 37 from 12 other rules. Add --notes to list them.` The summary still counts them. A pipe or a file always gets one line per finding, and so does any run with `--notes`, `--quiet` or `--fail-on note`.
- When stdout is a terminal, repeats of two rules are grouped when there are 4 or more (0.4.18). A pipe or a file still gets one line per finding, and so do `--quiet` and `--notes`. `duplicate-across-files`: lines of one file shared with the same other file are one entry that ends in `(and 12 more lines of this file: 14, 15, ...)`. `sec-skill-allowed-tools`: files with the same message as one already listed go in a block of their own, `path:line` on a line each. The `lint_steering` text groups them too. `json`, `sarif`, `github`, the summary counts, the exit code, baselines and fingerprints still have one entry per finding, so read `json` in a script.
- A blank line, then the summary. The summary uses the wording of the MCP tool (`Linted N files: ...`) and adds `, N suppressed` only when N is above 0. With no findings: `Linted N files: no issues found.`, or `Linted N files: no issues found, N suppressed.`
- When a walk of the root lints nothing (0.4.17), one line replaces the summary: `No steering files found in the current folder, so nothing was linted. Run asitis at the root of your repository, or pass the folder with --root.` A folder given with `--root` is named, an absolute one by its last part only. If the config ignores every file found, or none could be read, it says that instead. The exit code stays 0. `json`, `sarif` and `--fix-preview` print the line on stderr, and `summary.files` is 0 in the JSON. `--quiet` prints nothing. If the root has `.claude/settings.json`, `.mcp.json` or another file that `--include config` reads, a second line names up to three and gives the command: `There are .claude/settings.json and .mcp.json, which asitis reads only when you ask: npx -y asitis lint --include config` (with an absolute `--root`, or one with characters a shell could read, `add --include config to this command`). `github` prints it as a `::notice`, `json`, `sarif` and `--fix-preview` on stderr.
- A walk with no unsuppressed findings also names the files it checked, up to five, on the line after the summary: `Checked CLAUDE.md, AGENTS.md and .cursor/rules/a.mdc.` or `Checked a/CLAUDE.md, ... and 12 more.`
- When stdout is a terminal, a walk of the root ends with a blank line and one line on what the repo's agents load: `Claude Code loads about 26k tokens from 43 files when a session starts, Codex about 2.3k from 1. See which: npx -y asitis loads`. It names at most two agents, largest first, out of those the repo has files for (AGENTS.md counts for Codex), and is left out when nothing loads at the start or the walk was partial (too many links included). A pipe, a CI job (`CI` is set), a file, the Action, pre-commit (it names files), `--quiet`, `--fix-preview` and the other formats never get it, so don't parse it.
- Suppressed findings are not listed.
- When `.asitisrc.json` or the baseline hid or lowered a security finding, one more line says so, even with `--quiet`: `3 security findings hidden by .asitisrc.json (rules off: hidden-instruction, invisible-char, sec-hook-config) and 1 by the baseline. Hidden ones stay in the report, marked suppressed.` JSON and SARIF print it on stderr; SARIF also carries it in `invocations[0].toolExecutionNotifications`; `--format github` prints it as a `::warning`.

## JSON format

`JSON.stringify(report, null, 2) + "\n"`, where `report` is a `LintReport`:

```ts
interface LintReport {
  schemaVersion: 1;
  tool: { name: "asitis"; version: string };
  root: string;    // --root as given (default "."), backslashes turned into slashes; never made absolute
  summary: {
    files: number; errors: number; warnings: number; notes: number; suppressed: number;
    // only when .asitisrc.json or the baseline hid or lowered security findings
    hiddenSecurity?: { config: number; baseline: number; rules: string[]; ignoredFiles: string[] };
    // only when the walk stopped at a limit (exit code 4, see Exit codes)
    partial?: true;
  };
  findings: Finding[];  // suppressed ones included, marked
}
```

- `schemaVersion` stays 1 for all of 0.x. Fields are only added, never renamed or removed; consumers must ignore unknown fields.
- `summary.errors`, `warnings` and `notes` count unsuppressed findings only.

JSON Schema (draft 2020-12), to be vendored as `packages/mcp/schema/report-1.json` by WP1:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://asitis.app/schema/report-1.json",
  "type": "object",
  "required": ["schemaVersion", "tool", "root", "summary", "findings"],
  "properties": {
    "schemaVersion": { "const": 1 },
    "tool": {
      "type": "object",
      "required": ["name", "version"],
      "properties": { "name": { "const": "asitis" }, "version": { "type": "string" } }
    },
    "root": { "type": "string" },
    "summary": {
      "type": "object",
      "required": ["files", "errors", "warnings", "notes", "suppressed"],
      "properties": {
        "files": { "type": "integer", "minimum": 0 },
        "errors": { "type": "integer", "minimum": 0 },
        "warnings": { "type": "integer", "minimum": 0 },
        "notes": { "type": "integer", "minimum": 0 },
        "suppressed": { "type": "integer", "minimum": 0 },
        "partial": {
          "const": true,
          "description": "Present only when the walk stopped at the file, entry or time limit, so some steering files under the root were not linted. The CLI exits 4 then, unless --allow-partial is given."
        },
        "hiddenSecurity": {
          "type": "object",
          "description": "Present only when the repo's .asitisrc.json or baseline hid or lowered security findings.",
          "required": ["config", "baseline", "rules", "ignoredFiles"],
          "properties": {
            "config": { "type": "integer", "minimum": 0 },
            "baseline": { "type": "integer", "minimum": 0 },
            "rules": { "type": "array", "items": { "type": "string" } },
            "ignoredFiles": { "type": "array", "items": { "type": "string" } }
          }
        }
      }
    },
    "findings": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["ruleId", "severity", "category", "path", "line", "column", "endLine", "endColumn", "message", "fingerprint"],
        "properties": {
          "ruleId": { "type": "string", "pattern": "^[a-z][A-Za-z0-9-]*$" },
          "severity": { "enum": ["error", "warning", "note"] },
          "category": { "enum": ["format", "budget", "security", "drift", "config"] },
          "path": { "type": "string" },
          "line": { "type": "integer", "minimum": 1 },
          "column": { "type": "integer", "minimum": 1 },
          "endLine": { "type": "integer", "minimum": 1 },
          "endColumn": { "type": "integer", "minimum": 1 },
          "message": { "type": "string" },
          "fingerprint": { "type": "string", "pattern": "^[0-9a-f]{64}$" },
          "suppressed": {
            "type": "object",
            "required": ["kind"],
            "properties": { "kind": { "enum": ["inSource", "external"] }, "justification": { "type": "string" } }
          },
          "fix": {
            "type": "object",
            "required": ["safety", "diff", "edits"],
            "properties": {
              "safety": { "enum": ["safe", "review"] },
              "diff": { "type": "string" },
              "edits": {
                "type": "array",
                "items": {
                  "type": "object",
                  "required": ["startByte", "endByte", "replacement"],
                  "properties": {
                    "startByte": { "type": "integer", "minimum": 0 },
                    "endByte": { "type": "integer", "minimum": 0 },
                    "replacement": { "type": "string" }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
```

### Baseline file

`asitis lint --format json --write-baseline > .asitis-baseline.json` prints:

```json
{
  "schemaVersion": 1,
  "fingerprints": ["0a1b...", "..."]
}
```

Fingerprints of every finding that is not already suppressed, sorted, without duplicates (`baselineOf` in `baseline.ts`). Exit code is 0 whenever the baseline was written. The baseline is read through the `asitisrc` read class; WP2's policy decides its size limit with `maxBytesFor`.

## SARIF format

SARIF 2.1.0, one run, `JSON.stringify(log, null, 2) + "\n"`.

- `$schema`: `https://json.schemastore.org/sarif-2.1.0.json`, `version: "2.1.0"`.
- `runs[0].tool.driver`: `name: "AsItIs"`, `version`, `informationUri: "https://asitis.app"`, `rules[]`.
- `rules[]`: every rule from `activeRules()` in `rules/registry.ts`, in registry order. Planned rules are never listed. Each rule:
  - `id`
  - `shortDescription.text`: `summary`
  - `fullDescription.text`: `why`
  - `helpUri`: `https://github.com/Katta041/asitis-agent-tools/blob/main/docs/rules/<id>.md`, the page `gen-rule-docs.mjs` writes (`RULE_DOCS` in `format/sarif.ts`, `SITE` in the generator; a test keeps them equal)
  - `defaultConfiguration.level`: `defaultSeverity` (`error`, `warning`, `note` map one to one)
  - `properties.tags`: by category. `security` gives `["security"]`, `format` gives `["steering"]`, `budget` gives `["budget"]`, `drift` gives `["drift"]`, `config` gives `["steering"]`.
  - `properties["security-severity"]` for security rules only, so GitHub ranks them: `"8.0"` for error, `"5.0"` for warning, `"2.0"` for note.
- `runs[0].columnKind`: `"utf16CodeUnits"`. No `originalUriBaseIds` entry, so no absolute path ever appears in the file.
- Each finding is one result:
  - `ruleId`, `ruleIndex` (index into `rules[]`), `level` (the finding's severity), `message.text`.
  - `locations[0].physicalLocation.artifactLocation`: `uri` is the finding path with each segment percent-encoded by `encodeURIComponent` and joined with `/` (spaces, `#`, `%` and non-ASCII are encoded), `uriBaseId: "%SRCROOT%"`. GitHub code scanning reads `%SRCROOT%` as the checkout, so when `--root` is a relative subfolder the path is prefixed with it (`--root docs` gives `docs/CLAUDE.md`), as the github format does (`workspacePath` in `format/workspace.ts`). An absolute root or one starting with `..` is not prefixed. Fingerprints always use the root-relative path, so they do not change with `--root`.
  - `region`: `startLine`, `startColumn`, `endLine`, `endColumn` from the finding.
  - `partialFingerprints: { "asitis/v1": fingerprint }`.
  - `suppressions`: present only for suppressed findings, `[{ kind, justification? }]`. Suppressed results stay in the file.
  - `fixes`: with `--fix-preview`, `[{ description: { text: "<safety> fix for <ruleId>" }, artifactChanges: [{ artifactLocation (same as above), replacements: edits.map(e => ({ deletedRegion: { byteOffset: e.startByte, byteLength: e.endByte - e.startByte }, insertedContent: { text: e.replacement } })) }] }]`.
- `runs[0].invocations`: `[{ executionSuccessful: true }]` (a run that would exit 2 or 3 prints no SARIF; a partial run, exit 4, prints it with the partial-run line in `toolExecutionNotifications`).

## GitHub format

One workflow command per unsuppressed finding:

```
::error file=CLAUDE.md,line=12,col=1,endLine=12,endColumn=40,title=asitis(duplicate-rule)::Same rule as line 4 ...
```

- Command by severity: `error` is `::error`, `warning` is `::warning`, `note` is `::notice`. Notes are annotated only with `--annotate-notes`: every annotation lands on the pull request, and a note (a hidden comment, a missing final newline) is not worth a reviewer's attention there. Without the flag the output ends with `asitis: N notes are not shown as annotations; add --annotate-notes to show them`.
- Message escaping: `%` to `%25`, CR to `%0D`, LF to `%0A`.
- Property escaping (file and title): the same, plus `:` to `%3A` and `,` to `%2C`.
- Every annotation is exactly one output line that starts with `::`, and nothing else on stdout starts with `::`. The summary line is `asitis: Linted N files: ...` so it cannot be read as a command. Escaping CR and LF means no text from a file can start a line, so `::set-env`, `::add-mask` or a `::stop-commands::` token inside a file can never become a workflow command. WP1 must test exactly that with a fixture.
- `project.notes` become `::notice::<escaped note>`.

## Config

`.asitisrc.json` at the root, or `--config <file>` inside the root. JSON only, at most 64 KB, read through `sandbox.openAs("asitisrc", ...)`.

```json
{
  "$schema": "https://asitis.app/schema/asitisrc-1.json",
  "extends": "recommended",
  "rules": {
    "duplicate-rule": "off",
    "length": ["warning", { "claudeMdLines": 300 }],
    "sec-mcp-launcher": "error"
  },
  "ignore": ["vendor/**", "examples/**"],
  "overrides": [{ "files": ["docs/**"], "rules": { "contradiction": "off" } }],
  "include": ["skills", "config"]
}
```

- Severities in config: `error`, `warning`, `note`, `off`.
- `extends`: `recommended` (default) or `strict` (notes become warnings, `sec-*` rules on).
- Threshold options for `length`: `claudeMdLines`, `skillMdLines`, `cursorRuleLines`, `codexBytes`, `windsurfChars`, `memoryIndexLines`. Defaults stay in `limits.ts`.
- Any unknown key, unknown rule id (not in the registry, or planned), bad severity or bad option type throws `UserError` with `file line N: problem (did you mean "x"?)`. CLI: exit 2. MCP: the tool error text.
- In the MCP server the same file is read on every `lint_steering` call when it exists. The server never reads it for other tools. There, `include` and the extra scans that `strict` turns on are not applied (see Code path); severities, `off`, `ignore` and `overrides` are, except on security rules (next point).
- Security rules (category `security`) and the repo's own config. A repo you clone could ship an `.asitisrc.json` that turns off the very rules that would flag its hidden instructions. So:
  - `lint_steering` does not let the repo's config turn off, lower or ignore a security finding unless the call passes `trustRepoConfig: true`. The findings stay as they are and one line at the end says what the config asked for. This mirrors `include`: a repo's config can neither widen what is read nor hide what is found.
  - The CLI and the Action apply the config to security rules too, because you run them on purpose in your own repo. A security finding that `off`, `ignore` or the baseline hides stays in JSON and SARIF as a suppressed result (`kind: "external"`, with a justification), one lowered by a severity stays at its new level, and one summary line counts them all. `--fail-on-hidden-security` (on by default in the Action) exits 1 when that count is above 0.
  - An `ignore` pattern never drops the security findings of a file it matches: they are kept (suppressed, with the CLI) and the line names the file.
- `strict` also shows two inventory notes that are off by default because they fire on most repos: plain hooks in `.claude/settings.json` (`sec-hook-config`) and subagents without a `tools` list (`sec-skill-allowed-tools`).

## Suppression

```
<!-- asitis-disable-next-line duplicate-rule -- the two sections are alternatives -->
<!-- asitis-disable-file length -- generated reference, read on demand -->
```

- A rule id is required; there is no "disable everything".
- Rules with `suppressibleInline: false` in the registry (every `security` category rule: `hidden-*`, `invisible-char`, `bidi-control`, `unclosed-comment`, `unsafe-path`, `sec-*`, `secret-in-steering` and the rest) are not suppressed by a comment. The comment gets `suppression-not-allowed` (warning). They can be turned off in `.asitisrc.json` or the baseline only, because both show up in review, and even then only where the repo's config is trusted (see Config).
- An unknown id gives `unknown-suppression` (warning); a comment that suppressed nothing gives `unused-suppression` (note).
- Suppressed findings are counted in every summary and kept, marked, in JSON and SARIF.

## MCP side

- `lint_steering` takes `trustRepoConfig?: boolean` (default false): see Config for what it changes.
- `lint_steering` takes `include?: ("skills" | "config" | "config-local")[]`. Without it nothing beyond markdown is read, as in 0.2.5. With a value whose scan is not available yet, the result ends with a notice line and nothing extra is read.
- `lint_steering` text leaves suppressed findings out of the listing and says `N suppressed findings not listed.` at the end. `structuredContent.summary.suppressed` appears only when it is above 0, so 0.2.5 output stays byte-identical.
- `suggest_fixes {path?, paths?, rules?, safety?: "safe" | "all"}` is registered against `suggestFixes()` in `fix.ts`. WP7 owns its body and wording and never edits `server.ts`.
- `sends {all?: boolean}` scans the primary root only (never an extra `--root`, never a home folder). The text starts with the header line and the untrusted-data notice, lists at most 25 hosts per section and is cut at 24,000 characters; `structuredContent` (with `--structured`) has the result as JSON with at most 300 findings and `findingCount`.
- Results stay text-only by default; `--structured` adds the JSON.

## Read classes

`paths.ts` has eleven read classes. Markdown is the only one the server uses for steering files by default; `asitisrc` reads AsItIs's own config, and `gitmodules` reads one file, the root `.gitmodules`, only when a relative link is missing (to tell a submodule that is not checked out from a broken link). `project-files` reads `package.json` and Makefiles for script and target names, only with include `config`, so `dead-command` runs only then. It also reads files named `.gitignore` in every run, for their patterns: `stale-path`, which is on by default, skips paths they cover. `codex-skill` reads a skill's `agents/openai.yaml` when the skill sets `disable-model-invocation`, to see whether Codex has the same setting. `codex-config` and `gemini-settings` (0.6.0) are read by `loads`, `why` and `budget` without any opt-in, for the few keys that change which files Codex and Gemini CLI load; the table has the keys.

| Class | Policy file | Owner | Opened by |
|---|---|---|---|
| `markdown` | `policyRefusal` in `paths.ts` | WP0 | every tool |
| `asitisrc` | `policy/asitisrc.ts` | WP2 | `config.ts`, `baseline.ts` |
| `skill-script` | `policy/skill-script.ts` | WP5 | `checks/skills.ts` (include `skills`) |
| `agent-config` | `policy/agent-config.ts` | WP6 | `checks/agent-config.ts` (include `config`): the fixed config files, `.grok/config.toml`, files named exactly `.gitignore`, and `<uuid>.jsonl` files with a 4 KB limit (`checks/agent-leaks.ts`); also the root `package.json` and `pyproject.toml`, for the project's own name and URLs only (`checks/own.ts`) |
| `gemini-settings` | `policy/gemini-settings.ts` | gemini lab | `load/gemini.ts` (the Gemini CLI load model) and `load/why-items.ts`: `.gemini/settings.json` in the start folder, 256 KB at most, only `context.fileName`, `memoryBoundaryMarkers`, `includeDirectories`, `importFormat` and `skills.disabled`. A value taken from an environment variable is dropped |
| `gitmodules` | `policy/gitmodules.ts` | release | `lint.ts` (broken-link): the root `.gitmodules`, 64 KB at most, only its `path =` lines |
| `sends` | `policy/sends.ts` | sends | `sends/scan.ts` (the `sends` tool and `asitis sends`): markdown and steering files, scripts, and agent config files by name (MCP config, `settings*.json`, `config.toml`, `hooks.json`, `plugin.json`, `marketplace.json`, `gemini-extension.json`, `kimi.plugin.json`, Cursor's `environment.json`), 512 KB at most; `.claude.json` only at the top of the root with the `home` grant, which only `asitis sends --home` passes |
| `codex-skill` | `policy/codex-skill.ts` | skill portability | `checks/skill-fields.ts` (skill-field-ignored): files named exactly `agents/openai.yaml`, 64 KB at most, only whether `allow_implicit_invocation` is set |
| `codex-config` | `policy/codex-config.ts` | codex lab | `load/codex-chain.ts` (the Codex load model, and `checks/drift.ts` for a file over the 32 KiB): files named exactly `.codex/config.toml`, 256 KB at most, only `project_doc_fallback_filenames`, `project_doc_max_bytes`, and whether `developer_instructions` or `model_instructions_file` is set |
| `project-files` | `policy/project-files.ts` | 0.4.4 | `refs.ts` (dead-command with include `config`; the .gitignore lookups of stale-path in every run): files named exactly `package.json`, `Makefile`, `makefile`, `GNUmakefile` or `.gitignore` (the last needs no include), 1 MB at most; only script, dependency, target and ignore-pattern names are kept |
| `plugin-files` | `policy/plugin-files.ts` | 0.4.16 | `checks/plugin-manifest.ts` (include `config`): `plugin.json` and `marketplace.json` in `.claude-plugin/`, `.codex-plugin/`, `.cursor-plugin/` and `.agents/plugins/`, and the `.json` hook and MCP files a plugin loads, 1 MB at most; scripts are only checked for existence |

`sandbox.openAs(readClass, path, { baseDir?, headBytes?, grants? })` applies the shared refusals (`commonRefusal`: Windows streams and devices, `.env*`, `.git`, `node_modules`), then the class policy, to the path as asked and to the real path. `headBytes` reads only the first bytes (magic-byte checks) and skips the size limit. `grants` passes the call's include values, so the agent-config policy can allow `.claude/settings.local.json` only for `config-local`. The policy stubs refuse everything until their track lands. `sandbox.listDir(path)` lists a folder without following symlinks or reading files.
