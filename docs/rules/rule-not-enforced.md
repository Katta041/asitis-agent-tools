# rule-not-enforced

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| config | note, varies (see below) | several files or the folder layout | no | yes |

Severity: a note; a warning when an allow rule or defaultMode acceptEdits in the same settings pre-approves what the line forbids.

## What it catches

A file Claude Code loads forbids a command or a path, and no permission rule or hook backs it.

A line in a file Claude Code loads that forbids one command or one path, when the project's own `.claude/settings.json` does nothing about it: no `permissions.deny` or `permissions.ask` rule that matches, and no `PreToolUse` hook on the tool. Claude Code's docs put it plainly: CLAUDE.md "shapes Claude's behavior but is not a hard enforcement layer", and settings rules "are enforced by the client regardless of what Claude decides to do". So "Never force push" with nothing behind it holds only while the model follows it.

The finding sits on the rule's line and gives the permission rule to add. It needs `--include config`, because it has to read the settings file.

What counts as a prohibition:

- A command: "Never run `terraform apply`", "never force push", "NEVER push to main", "Do not use npm or yarn", "never skip hooks with `--no-verify`".
- A path: "Don't edit `.env`", "Never hand-edit `src/generated/`", "Never read `secrets.json`". A path with a folder part has to exist in the repo, and the rule is anchored at the project root.
- "Never push without asking" and "do not commit unless the user asks" map to `permissions.ask`, not `deny`. Claude Code's default mode already asks before a command or an edit, so these are reported only when the project's settings take the prompt away: an allow rule that covers the command, or `permissions.defaultMode: "acceptEdits"` for an edit. "Never read X without asking" is always reported, because reads in the project never prompt.
- List items under a heading such as "### Never" or "Do NOT:".

Three outcomes, kept apart:

- **A deny or ask rule has to do with it**: nothing is reported. The match is loose on purpose: `Bash(git push --force:*)` settles "never force push" even though it misses `-f`.
- **A hook could cover it**: a `PreToolUse` hook whose matcher sees the tool, or `enabledPlugins` (plugins bring hooks that are not in the repo). AsItIs doesn't read or run hook scripts, so it can't tell. No finding; one notice after the findings says how many rules were not judged and why. A settings file that isn't valid JSON gets the same notice.
- **Neither**: a note. It's a warning when the same settings pre-approve the forbidden thing: an allow rule that covers the command (`Bash(git:*)` next to "never force push"), or `defaultMode: "acceptEdits"` next to "never edit `dist/`".

`permissions.defaultMode` in a project file, tried on 2.1.357: `acceptEdits` let Edit and Write run with no prompt; `auto` and `bypassPermissions` changed nothing (the docs say a project file can't set them); `dontAsk` refused every call no allow rule covered, so with `dontAsk` a rule counts as backed unless an allow rule opens it. The mode is mentioned in a message only when it changes the outcome.

A hook counts only if it could see the call: its matcher covers the tool (`mcp__.*` or `Read|Grep` don't cover Bash), a handler has a `type`, a handler's `if` doesn't narrow it to another command, and `disableAllHooks` isn't set.

Only the project's settings are read (`.claude/settings.json` in the file's folder and above, plus `.claude/settings.local.json` with `--include config-local`). A rule in your personal `~/.claude/settings.json` or in managed settings is invisible here, and the message says so.

What stays quiet, by design: style rules ("never use `any`"), rules about what goes into a commit ("never commit secrets", "never commit directly to main"), anything with a condition or a scope ("never run X on production", "never push without a PR", items under "When reviewing PRs:"), soft wording ("avoid", "should not"), commands with a placeholder, and files Claude Code doesn't load as instructions (skills, commands, other tools' rule files, examples, templates, fixtures, vendored and translated copies).

Claude Code only. Codex, Grok Build, Gemini CLI and Copilot have their own approval and sandbox settings; I haven't verified how each maps a rule like this, so they are not checked.

### What the suggested rules block
Each rule was put alone in a throwaway repo's `.claude/settings.json` and tried with `claude -p` on Claude Code 2.1.357 (26 Dec 2026), with Bash, Edit, Write and Read allowed on the command line.

| Rule in `permissions.deny` | Blocked | Still ran |
| --- | --- | --- |
| `Bash(git push *)` | `git push`, `git push origin main`, `cd . && git push`, `echo hi; git push`, `FOO=1 git push`, `timeout 5 git push`, `/usr/bin/git push`, `command git push`, `env git push`, `echo "$(git push)"`, a `for` loop around it | `git -C . push`, `git -c k=v push`, `sh -c 'git push'` |
| `Bash(git push *--force*)` | `--force` in any position, `--force-with-lease` | `git push -f` |
| `Bash(git push *--force)` + `Bash(git push *--force *)` | `--force` in any position | `--force-with-lease` (on purpose) |
| `Bash(git push -f*)` + `Bash(git push * -f*)` | `-f` in any position | `git push origin bug-fix` (on purpose) |
| `Bash(git push * main)` + `Bash(git push * main *)` | `git push origin main`, with flags before or after | a bare `git push` on main, `git push origin HEAD:main`, a branch called `maintenance` |
| `Bash(terraform apply *)` | `terraform apply`, `terraform apply -auto-approve`, `cd x && terraform apply` | `terraform -chdir=. apply` |
| `Bash(rm *-rf*)` + `Bash(rm *-fr*)` | `rm -rf x`, `rm -v -rf x`, `rm -fr x` | `rm -r -f x`, `rm -Rf x` |
| `Bash(git commit *--no-verify*)` | the flag in any position | `git commit -n` |
| `Bash(git reset --hard *)` | `git reset --hard`, `git reset --hard HEAD` | `git reset HEAD --hard` |
| `Bash(docker compose down -v*)` + `Bash(docker compose down * -v*)` | `-v` in any position | `docker compose down my-v` (on purpose) |
| `Bash(./deploy.sh *)`, `Bash(npm run deploy *)`, `Bash(make deploy *)` | the command with and without arguments | `bash deploy.sh`, `sh ./deploy.sh`, `make -C . deploy` |
| `Bash(sudo *)`, `Bash(npm *)` | the bare command, with arguments, after a pipe | `npx` |
| `Edit(.env)` | Edit and Write on `.env` and `sub/.env`, `echo A=1 >> .env`, `sed -i` on it | `python3 -c "open('.env','a')..."`, any read |
| `Read(.env)` | Read, Edit, Write and Grep on it, `cat .env` | `grep -r TOKEN .`, a script that opens the file |
| `Edit(/gen/**)`, `Edit(gen/**)`, `Edit(package-lock.json)`, `Edit(*.lock)` | Edit and Write under the path, `echo x >> gen/a.txt` | edits elsewhere |

A deny or ask rule also held with `--permission-mode bypassPermissions`. A `PreToolUse` hook on Bash that greps the command and exits 2 blocked all three forms the deny rule missed (`git -C . push`, `sh -c 'git push'`), which is why a hook is the better guard for anything that matters, and why this check stays quiet when one exists. For push-to-main, branch protection on the server is the guard that can't be talked around.

Settings are per start folder: a deny rule in `sub/.claude/settings.json` did nothing for a session started at the root, and the root's rule did nothing for a session started in `sub/`. The check counts a rule in any folder above the file, so it can miss a gap, never invent one.

### How often
On the top-1,000 repo scan (1,065 repos, 22 Dec 2026): 236 such prohibitions in 142 repos. 4 had a matching deny rule, 23 could not be judged (a hook or plugins), and 209 had nothing in the repo behind them; 109 of the 142 repos have no `.claude/settings.json` at all. 64 of the 209 are "not unless asked" rules the default mode already covers, so the check reports 143 findings in 98 repos, which is why it's a note and behind `--include config`. A second reader labelled every extraction: 238 of 248 right before the last fixes, and 233 of 236 after them (the three left are scoped by a section heading or an exception in the next sentence).

## Why it matters

Claude Code's docs say CLAUDE.md shapes behavior but is not an enforcement layer; permission rules and PreToolUse hooks are what the client enforces. "Never force push" with nothing behind it holds only while the model follows it. Only the project's .claude/settings.json is read, so a rule in your personal, local or managed settings is not seen. Needs --include config.

## Bad example

`CLAUDE.md`:
```markdown
- Never force push.
- Don't edit `.env`.
```
with no `.claude/settings.json`, or one that only has allow rules.

## Good example

The same lines, plus `.claude/settings.json`:
```json
{
  "permissions": {
    "deny": [
      "Bash(git push *--force*)",
      "Bash(git push -f*)",
      "Bash(git push * -f*)",
      "Edit(.env)"
    ]
  }
}
```

## How to fix

Add the rules from the message to `permissions.deny` (or `permissions.ask` for "not without asking") in `.claude/settings.json` and commit it, so everyone who works in the repo gets them. Keep the line in CLAUDE.md too: it tells the model why. If the rule matters, add a `PreToolUse` hook as well, since a Bash rule matches the command text and not `sh -c` or a script. If you enforce it somewhere this check can't see (your own settings, managed settings, a server-side branch rule), turn the finding off for that line with `<!-- asitis-disable-next-line rule-not-enforced -->`.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line rule-not-enforced -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file rule-not-enforced -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "rule-not-enforced": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[Claude Code docs: How Claude remembers your project](https://code.claude.com/docs/en/memory), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/rule-not-enforced.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
