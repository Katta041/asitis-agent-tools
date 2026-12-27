# asitis

The short name for the `asitis` CLI. It checks CLAUDE.md, AGENTS.md, SKILL.md, Cursor rules and other agent steering files for hidden instructions, invisible characters, token budget and files your agent never loads. Read-only: it never writes, runs or fetches anything.

```bash
npx -y asitis lint
```

Run it at the root of a repo, without a version, because an exact one fails where npm is told to wait before taking new releases. Pin it in CI (`npx -y asitis@0.4.18 lint`) so a run can't change under you. On one with a CLAUDE.md next to an AGENTS.md it prints:

```text
AGENTS.md:1:1 warning agents-md-shadowed Claude Code skips this AGENTS.md because CLAUDE.md exists, and a CLAUDE.md in this folder or above switches off its AGENTS.md fallback. Add the line @AGENTS.md to CLAUDE.md, or set Project instructions to claude-md-and-agents-md in /config. Copilot CLI reads both files, so with the import it loads AGENTS.md twice (github/copilot-cli issue 5762); a symlink avoids that

Linted 2 files: 0 errors, 1 warning, 0 notes.
```

If it says `No steering files found`, run it at the root of your repo. `asitis loads` shows what each agent reads when a session starts, and `asitis budget` shows the tokens. Needs Node 22.13 or later.

If npm stops with `EBADDEVENGINES`, the project's `package.json` asks for another package manager, such as pnpm, through `devEngines`. `npx --prefix=~/ -y asitis lint` gets past it. If it stops with `ETARGET`, you pinned a version newer than the repo's `min-release-age` allows. Leave the version out, or pin an older one. `--prefix=~/` works there too, but it skips the wait the repo chose.

This package only points at [@asitis/mcp](https://www.npmjs.com/package/@asitis/mcp), pinned to the same version, where the CLI and the MCP server live. Docs, the rule list, the GitHub Action and the Claude Code plugin are in the [main repo](https://github.com/Katta041/asitis-agent-tools). If it catches something in your repo, a star there helps other people find it.

In CI on pull requests from people you don't trust, add `--prefix=~/` so npx doesn't run a copy committed in the project's `node_modules`. [docs/ci.md](https://github.com/Katta041/asitis-agent-tools/blob/main/docs/ci.md) explains why.

MIT
