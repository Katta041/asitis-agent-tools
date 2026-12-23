# AsItIs GitHub Action

Lints the agent steering files in your repo (CLAUDE.md, AGENTS.md, SKILL.md, Cursor rules, Copilot instructions, GEMINI.md and the rest) on every pull request. Findings show up as annotations on the changed lines, and you can send them to code scanning as SARIF.

It runs the `asitis` CLI that is committed in this repo at `action/asitis.mjs`. Nothing is downloaded or installed when the job runs, and the linter only reads files: no network, no writes apart from the SARIF file you ask for.

## Quick start

Copy this into `.github/workflows/steering-lint.yml`. It needs read access to the code and nothing else.

```yaml
name: steering-lint

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  asitis:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 22
      - uses: Katta041/asitis-agent-tools@v0.4.16
        with:
          sarif-file: ""
```

`actions/setup-node` is required: the linter needs Node 22.13 or later and the runner's own Node is often older. Without it the step stops with one line that says so.

To pin this action to a commit as well, look up the commit the tag points to and use that SHA in place of `v0.4.16`. The tag is annotated, so ask for the peeled ref (`^{}`); the plain ref gives the tag object's SHA, which `uses:` does not accept:

```
git ls-remote https://github.com/Katta041/asitis-agent-tools 'refs/tags/v0.4.16^{}'
```

GitHub shows at most 10 annotations of each type (error, warning, notice) per step on the pull request. The step log has every finding, and the SARIF file below has them all in one place.

## With code scanning

Code scanning has to be available for the upload to work: every public repo has it, and a private repo needs GitHub Code Security (part of GitHub Advanced Security). Without it the upload gets a 403, "Code scanning is not enabled". The upload step runs with `continue-on-error`, so that 403 shows as a warning and the job result still comes from the lint alone: a clean lint stays green and findings still fail it.

Uploading SARIF needs `security-events: write`, so give it to this one job only. On a private repo the upload also reads the workflow run, which needs `actions: read`. Pull requests from forks never get these permissions, which is why the upload below runs on pushes to `main` only. Annotations still appear on every pull request.

```yaml
name: steering-lint

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  asitis:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
      actions: read # needed on private repos; harmless on public ones
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 22
      - uses: Katta041/asitis-agent-tools@v0.4.16
        with:
          upload-sarif: ${{ github.event_name == 'push' }}
```

The upload uses `github/codeql-action/upload-sarif`, pinned to a commit inside `action.yml`. That is GitHub's own action talking to GitHub; the linter itself never touches the network.

## Inputs

| Input | Default | What it does |
|---|---|---|
| `paths` | empty | Files to lint, one per line (a path may contain spaces), or separated by spaces on one line. Empty lints every steering file under `root`. |
| `root` | `.` | The one folder the linter may read, as a path relative to the repo top. An absolute path inside the workspace is made relative. Leave it at the repo top so annotation paths match your files. |
| `fail-on` | `error` | Lowest severity that fails the step: `error`, `warning`, `note` or `never`. |
| `format` | `github` | What the log shows. `github` makes each error and warning an annotation; `text` and `json` print the report. |
| `annotate-notes` | `false` | Set to `true` to annotate notes too when `format` is `github`. Notes (a hidden comment, a missing final newline) still count in the `notes` output either way. |
| `include` | empty | Comma-separated opt-in scans: `skills`, `config`, `config-local`. Empty reads markdown steering files only. |
| `config` | empty | Config file inside `root`. Empty uses `.asitisrc.json` at the root if there is one. |
| `baseline` | empty | Baseline file inside `root`. Findings listed there are reported as suppressed and do not fail the step. |
| `sarif-file` | `asitis.sarif` | Where to write the SARIF 2.1.0 report. Empty skips it. |
| `upload-sarif` | `false` | `true` uploads the SARIF file to code scanning. Needs a public repo or GitHub Code Security, and `security-events: write`. A failed upload never changes the job result. |
| `allow-partial` | `false` | Pass when the repo is too big to search in full (more than 1,000 steering files, 200,000 folder entries or the time limit) and nothing it did find fails. Off by default, so a partial run fails with exit code 4. |
| `fail-on-hidden-security` | `true` | Fail the job when the repo's own `.asitisrc.json` (a rule turned off, a lower severity, an `ignore` pattern) or the baseline hides a security finding. See below. |
| `budget-diff` | `false` | `true` writes the change in always-loaded tokens per agent, this pull request against its base, to the job summary. Needs `fetch-depth: 0` on checkout. See [Token change on pull requests](#token-change-on-pull-requests). |
| `budget-base` | empty | The commit, branch or tag `budget-diff` compares with. Empty uses the pull request's base. Set it to use `budget-diff` on push events. |
| `comment` | `false` | With `budget-diff`, also post the table as a pull request comment, and edit that same comment on later pushes. Needs `pull-requests: write`. A failed post is a warning, never a failure. |
| `comment-author` | `github-actions[bot]` | The account that owns the budget comment. Only a comment by this account that starts with the hidden marker is edited, never anyone else's. Set it when `github-token` is a personal or app token. |
| `github-token` | `${{ github.token }}` | Token for that comment. Only read when `comment` is `true`. |

## Outputs

| Output | Meaning |
|---|---|
| `exit-code` | 0 clean, 1 findings at or above `fail-on`, 2 a setup problem you can fix, 3 a bug in asitis, 4 a partial run (the repo was too big to search in full; what was found is still annotated and in the SARIF file). |
| `errors` | Number of errors, not counting suppressed ones. |
| `warnings` | Number of warnings, not counting suppressed ones. |
| `notes` | Number of notes, not counting suppressed ones. |
| `sarif-file` | Path of the SARIF file, or empty. |
| `budget-changed` | With `budget-diff`: `true` when any agent's always-loaded tokens changed, `false` when none did, empty when nothing was compared: `budget-diff` is off, the event has no pull request, or the pull request's files are not checked out. Test for `== 'true'` or `== 'false'`, since empty is neither. |

The step fails on exit code 1, 2, 3 or 4. For 4, point `root` at a subfolder, list `paths`, or set `allow-partial: true`. When you want the numbers without failing the job, set `fail-on: never` and read the outputs.

## Token change on pull requests

Every line added to `CLAUDE.md` or `AGENTS.md` is loaded into every session, by every agent that reads the file. With `budget-diff: true` the Action counts what each agent loads at the start of a session on the pull request's base and on the pull request, and writes the difference to the job summary:

```
| Agent       | Before | After | Change        |
|-------------|-------:|------:|--------------:|
| Claude Code |  6,800 | 5,770 | -1,030 (-15%) |
| Codex       |  6,541 | 5,511 | -1,030 (-16%) |
```

Below that it lists each file whose count changed (new, deleted, renamed, or pulled in by an `@import`), and subfolders where a session started there loads something different. It is the same count as `asitis budget`, run on both commits. The base is read straight from `.git`: nothing is checked out and nothing is fetched, so the checkout must already have the base commit. Set `fetch-depth: 0` (with the default pull request checkout, `fetch-depth: 2` is enough). Without it the step fails with one line saying so.

To also get the table as a pull request comment, add `comment: true` and give the job `pull-requests: write`. The Action posts one comment and edits it on every later push, so a busy pull request still has one comment. A pull request that changes no steering file gets none. Pull requests from forks get a read-only token, so there the comment is skipped with a warning and the table stays in the job summary.

```yaml
name: steering-lint

on:
  pull_request:

permissions:
  contents: read

jobs:
  asitis:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write # only for comment: true
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
          fetch-depth: 0
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 22
      - uses: Katta041/asitis-agent-tools@v0.4.16
        with:
          sarif-file: ""
          budget-diff: true
          comment: true
```

Which commit is the base: with the default pull request checkout (the merge commit GitHub makes), its first parent, so the table shows exactly this pull request's change. If you check out the pull request's head instead, the merge base of the base branch and that head, so commits that landed on the base branch since the branch was cut do not show up reversed. `budget-base` overrides both. If `actions/checkout` puts the repo in a subfolder (`path: sub`), set `root: sub` as well.

Don't switch to `pull_request_target` to get comments on fork pull requests unless you have to. The Action never runs code from the checkout, but under that trigger the token can write to your repo. If you do use it: keep the job's `permissions` to `contents: read` and `pull-requests: write`, keep `persist-credentials: false`, and run nothing else from the pull request's files in that job.

`pull_request_target` checks out the base branch unless you tell it otherwise, and comparing the base branch with itself would always say "no change". So on any event other than `pull_request`, the step first checks that the pull request's head commit is what's checked out, or is in its history. If it isn't, the step prints a notice and skips: nothing goes in the job summary, a budget comment from an earlier run is left alone, and `budget-changed` stays empty. That holds with `budget-base` set too.

The counts are estimates (about 4 characters per token), and only project files count: `~/.claude/CLAUDE.md`, personal skills and plugins are not in the repo. Locally, `asitis budget --base main` prints the same comparison against the working tree.

## Adopting it on a repo with existing findings

Write a baseline once and commit it. Old findings then show as suppressed, and only new ones fail the check.

```
npx -y asitis@0.4.16 lint --format json --write-baseline > .asitis-baseline.json
```

```yaml
      - uses: Katta041/asitis-agent-tools@v0.4.16
        with:
          baseline: .asitis-baseline.json
```

## Security findings the config or baseline hides

`.asitisrc.json` and the baseline live in the repo, so a pull request can change them. A pull request that adds a hidden instruction to `CLAUDE.md` could also turn off `hidden-instruction` in `.asitisrc.json`, or add the finding's fingerprint to the baseline, and the lint would pass. To stop that, the linter never drops a security finding silently: each one that the config or baseline hides stays in the JSON and SARIF as a suppressed result, and one line says how many there are and why:

```
3 security findings hidden by .asitisrc.json (rules off: hidden-instruction, invisible-char, sec-hook-config) and 1 by the baseline. Hidden ones stay in the report, marked suppressed.
```

With `fail-on-hidden-security: true` (the default) the job fails whenever that count is above zero. So a pull request that hides a security finding fails, whichever file it changed to do it, and so does every later run until someone fixes the finding or turns the option off.

We chose that over diffing `.asitisrc.json` and the baseline against the base branch. The diff would need the base commit in the checkout (`fetch-depth: 0`) or an API call, and a pull request that edits those files without hiding a security finding is not a risk. If your team has reviewed and accepted a hidden security finding, set `fail-on-hidden-security: false` in the workflow. That change is in the workflow file, where reviewers see it.

Findings that are not in the security category (length, duplicates, broken links and so on) can be turned off or baselined as before; this option only looks at security findings.

## README badge

Once the job passes, you can show it in your README:

```markdown
[![checked with AsItIs](https://img.shields.io/badge/checked%20with-AsItIs-007370)](https://asitis.app)
```

The badge is static. It says the repo's steering files are checked by this Action, not the result of the last run. `asitis lint --badge` prints the same snippet locally, and only after a run with no errors or warnings.

## What it does, step by step

1. Checks that `node --version` is 22.13 or later. If not, it prints one line telling you to add `actions/setup-node`, and exits 2.
2. Runs `node action/asitis.mjs lint --format github` (or the format you chose), with `--fail-on-hidden-security` unless you turned it off. Each finding becomes one `::error`, `::warning` or `::notice` line. Text from your files is escaped, so a file cannot start a workflow command of its own.
3. If `sarif-file` is set, runs a second pass with `--format sarif` into that file.
4. If `upload-sarif` is `true`, uploads the file. A failed upload is a warning, not a failure.
5. If `budget-diff` is `true`, runs `node action/budget-diff.mjs`: `asitis budget --base <base>` twice (once, and nothing after it, when the pull request's files are not checked out) (JSON for the `budget-changed` output, Markdown for the job summary) and, with `comment: true`, one GitHub API call to list the pull request's comments and one to post or edit its own (only a comment by `comment-author`). The token is never passed to the CLI. That comment is the only network call the Action makes itself.
6. Fails the step if the lint pass exited non-zero. A partial run (exit 4) still writes the counts and the SARIF file first.

Inputs are handed to the script as environment variables, never pasted into shell code, so a strange path or file name cannot run commands.

More setups (pre-commit, GitLab CI, plain npx) are in [docs/ci.md](../docs/ci.md).
