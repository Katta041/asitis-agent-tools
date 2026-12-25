# asitis sends

`asitis sends` lists every place an agent setup can send data, and what would send it. Point it at a repo, a plugin or a skill folder and it reads the skills, slash commands, hooks, MCP configs and agent settings in there, then prints the outside hosts they talk to, grouped by what happens: data posted out, a script downloaded and run, a hook that fires on every event, a gateway that sees all your model traffic. With `--home` it does the same for the config on your own machine and adds the vendor telemetry switches and whether you've turned them off.

It reads files. It doesn't run anything it finds, doesn't resolve or connect to any host, and doesn't write anything. The MCP server has the same scan as the `sends` tool.

I wrote it because the "my agent setup was sending something I didn't know about" stories kept coming (an email in a User-Agent header, a plugin posting the user's app idea to its own host, a background daemon), and every time someone found out by reading the files by hand. This is that read, done the same way each time, with file and line for every host so you can decide for yourself.

## Run it

```sh
asitis sends                    # the current folder
asitis sends path/to/plugin     # a repo, plugin or skill folder
asitis sends --home             # your own agent config
asitis sends --all              # also plain downloads and every finding per host
asitis sends --md               # a markdown table to paste into an issue
asitis sends --json             # same data as JSON (also --format json)
asitis sends --fail-on high     # exit 1 when anything high is found, for CI
```

Exit codes match `asitis lint`: 0 when nothing is at or above `--fail-on` (the default is `never`, so a plain run exits 0), 1 when something is, 2 for a mistake you can fix (one line on stderr, no path), 3 for a bug in asitis, and 4 when the walk stopped at the file limit (60,000 files) or the 5-minute limit. `--allow-partial` turns 4 back into 0 or 1.

Your home folder and the filesystem root are refused as a folder, like everywhere else in asitis. Use `--home` for your own config.

## What it reads

| Thing | Files | What gets reported |
|---|---|---|
| Skills, slash commands, subagents | `SKILL.md` and everything in its folder, `commands/*.md`, `agents/*.md` in a plugin or a dot-folder | `curl` and `wget` in shell blocks and inline code: posts, pipe-to-shell, download-then-run (also when the two halves are in separate code blocks) |
| Steering files | `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursor/rules/*.mdc`, `.kiro/steering`, Copilot instructions | same |
| Scripts | `.sh .py .js .mjs .ts .ps1` inside a skill folder or `hooks/`, plus any script a hook command points at (inside the folder) | `fetch`, `axios`, `requests`, `httpx`, `urlopen` and similar, with or without a body. A urllib `Request` built on one line and opened on another, `http.request("POST", ...)` wrappers, curl arguments kept in a bash array |
| Hooks | `hooks.json`, hooks in `settings.json` and `plugin.json`, `.cursor/hooks.json` | HTTP hooks and the event they fire on, network commands in command hooks. A hook script that posts is at least medium, even when the host comes from the environment |
| MCP | `.mcp.json`, `mcp.json`, `mcp.*.json`, `*.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, Copilot CLI's `.copilot/mcp-config.json`, `[mcp_servers]` in Codex `config.toml`, Gemini settings, `gemini-extension.json`, `kimi.plugin.json`, `.github/plugin/plugin.json`, servers written inline in `marketplace.json`, and `~/.claude.json` with `--home` | remote servers by host, `npx`/`uvx`/`docker run` servers with no pinned version, a credential in a server URL's query string (masked) |
| Agent settings | `.claude/settings.json` and `settings-*.json` variants, `.codex/config.toml`, `.gemini/settings.json` | model gateways (`ANTHROPIC_BASE_URL` and the provider variants, Codex `openai_base_url` and custom providers), OpenTelemetry exporters and whether prompt text goes with them, allow rules that open the network, credentials pasted into allow rules |
| Cursor background agent | `.cursor/environment.json` | `install`, `start` and terminal commands, read like a shell block |
| Vendor defaults (`--home` only) | the settings above plus your shell environment | Claude Code metrics, error reports, `/feedback` and the session survey; Codex analytics and `/feedback`; Gemini CLI usage statistics. Each one on or off, with the switch |

The vendor rows come from the vendors' own pages, read on 22 December 2026, and each one cites its page in `packages/mcp/src/sends/vendors.ts`: Claude Code [data usage](https://code.claude.com/docs/en/data-usage), [env vars](https://code.claude.com/docs/en/env-vars) and [monitoring](https://code.claude.com/docs/en/monitoring-usage); Codex [advanced config](https://learn.chatgpt.com/docs/config-file/config-advanced) and [config reference](https://learn.chatgpt.com/docs/config-file/config-reference); Gemini CLI [configuration](https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md) and [telemetry](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/telemetry.md). "ON" means nothing on this machine turns it off. It doesn't mean I watched it send anything.

## Levels

- **High:** data posted to a named host with no credential of yours on the request, a script downloaded and run, HTTP hooks, third-party model gateways, credentials in permission rules or MCP server URLs, and exporters that include prompt text.
- **Medium:** remote MCP servers, unpinned MCP packages, API calls signed with your own key from the environment, open network permissions, and a hook script that posts to a host set at run time.
- **Info:** plain downloads, and posts from skills to a host set at run time that the file doesn't name. These are counted in the text report; `--all` lists them.
- **Only with `--all`:** wording that may tell the agent how to get a command past a safety check, at info. Up to 0.4.11 this was high and on by default, but all 13 hits I read on public repos were wrong (review checklists that say "must not bypass a safety check", a citation policy, a skill scanner's list of attack phrases), so it's off unless you ask for it.

## How well it works

Before folding it into asitis I ran it on 50 skill and plugin repos it had never seen and labelled them first, with AI help (22 December 2026). At medium and high it reported 477 findings, and I couldn't find a wrong one among them (233 of those are high). It found 351 of the 356 in-scope labels with a named outside host (99%), 343 of them at medium or above. Five hook scripts in the set post data, and all five show up at medium or above, with the variable the host comes from (a sixth one I'd labelled turned out to be a HEAD request). The whole set takes under 8 seconds on a laptop, process start included.

0.4.12 reports 476 there: the one gone is a page in a skill's `tests/` folder repeating a send the skill's script already shows. Still none wrong, same labels found.

That's my judgment of my own tool, so read "no wrong ones" as "none I could find in 477", not as a promise.

## What it won't tell you

- A host built at run time (`fetch(config.endpoint)` style) shows as "(host set at run time)" with the variable it comes from, and the env variable when the file reads one. URLs kept in a dict or built inside a helper aren't followed, so some of these stay at info.
- It doesn't parse shell. It joins continued lines, tracks `VAR="https://..."` assignments and arrays, and matches flags. Obfuscated commands (base64, `eval` of a built string) get past it. It's for finding what a careless or pushy plugin does, not for catching malware.
- Python and JS code blocks inside markdown are skipped on purpose. In skills they're nearly always sample code for your app.
- Folders named `test`, `tests`, `__tests__`, `fixtures`, `__fixtures__`, `testdata` or `test-data` aren't walked: what's in them is test input, often wrong on purpose. A skill or command with one of those names (`skills/test/`) is still read, and so is a script a hook names, wherever it is.
- Scripts outside skill and hook folders are read only when a hook command names them. A command that tells the agent to run `scripts/foo.sh` isn't followed yet.
- It can't see what compiled binaries, npm packages or MCP servers do once they run. It tells you a server is remote or unpinned; what the server does with your data is between you and its code.
- Vendor switches cover Claude Code, Codex and Gemini CLI. Cursor keeps its privacy setting in an app database, which isn't read.

## Privacy and limits

- It prints header and env variable names, never their values. Credentials found in permission rules and server URLs are masked, URLs are printed without userinfo or query strings, and control characters from a file are escaped.
- `--home` shows paths with `~` and only the folder name of each project in `~/.claude.json`. Still read a report before you share it.
- Every read goes through the same sandbox as the rest of asitis: nothing outside the folder (or your home folder with `--home`), no `.env` files, no `.git`, no `node_modules`, and symlinks are not followed. Files over 512 KB and binaries are skipped.
- The MCP tool scans only the folder the server was started with. It has no home scan, lists at most 25 hosts per section and cuts its text at 24,000 characters; the CLI has the full list.
