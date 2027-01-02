# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** ([direct link](https://github.com/Katta041/asitis-agent-tools/security/advisories/new)). Do not open a public issue.

Include the version, your operating system and Node version, and the smallest steps or files that reproduce the problem. We aim to acknowledge reports within five working days and to agree a disclosure date with you once a fix is ready.

## Supported versions

Only the latest released version of `@asitis/mcp` and of the `asitis` plugin receives security fixes.

## Scope

In scope, for example:

- reading any file outside the configured root, or any file that is not on the markdown allowlist (including `.env*` and `.claude/settings*.json`) without the opt-in scan that lists it (`skills` for skill scripts; `config` for agent settings, MCP config, plugin and marketplace manifests with the hook and MCP files they name, `.gitignore` files, the first 4 KB of `<uuid>.jsonl` files, and the `package.json` and Makefile files the `dead-command` rule checks). Without any opt-in it also reads the patterns in `.gitignore` files, the root `.gitmodules`, `agents/openai.yaml` next to a SKILL.md that sets `disable-model-invocation`, two values from `.codex/config.toml` (the fallback file names, which it shows, and the byte limit), and five keys of `.gemini/settings.json` (`context.fileName`, `memoryBoundaryMarkers`, `includeDirectories` and `importFormat`, and `skills.disabled`). It shows the file and folder names those keys lead to, and never quotes anything else in these files;
- any write, network connection or child process started by the server or the guard hook;
- input that makes a tool call exceed its time budget or exhaust memory;
- the plugin's vendored server not matching its SHA-256 pin.
- looking above the root for anything but the name `.git`. `loads`, `why` and `budget` ask whether an entry called `.git` exists in the root and in up to 64 folders above it, to tell a project without a Git repository from a folder inside a bigger one. Nothing up there is opened or listed, and under the plugin's permission flags the question is refused and asitis says it can't tell;
- `asitis budget --base` reading anything but git refs and objects, or reading outside the git folder it found. That command (CLI only, never the MCP server) reads the repository's own `.git` folder, which may sit above the root folder. A `.git` that is a symlink is refused (git follows it; asitis does not). A `.git` file is followed only to a linked worktree whose `gitdir` file names that very path (a hard link to it does not count), or to a submodule under `<superproject>/.git/modules/` in a folder above, where neither `.git` nor `modules` is a symlink; any other pointer is refused. `.git/objects` must resolve inside the git folder. `commondir` must hold the worktree under its `worktrees/` folder. Every ref, packed-refs, object and pack file must resolve, after `realpath`, inside that git folder, and symbolic refs must be valid ref names. Alternates that point outside the repository (`git clone --reference` or `--shared`) are not read. Object sizes are capped (blobs by `--max-file-mb`, everything else at 32 MB) before anything is inflated or allocated.

Out of scope: a model following instructions it read in a file (the server labels content as untrusted and reports hidden instructions, but cannot stop a model from obeying text), and bypasses of the guard hook, which is documented as an accident guard, not a security boundary.
