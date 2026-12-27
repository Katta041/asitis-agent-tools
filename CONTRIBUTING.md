# Contributing

Issues and pull requests are welcome, and you do not need to write code to help.

## Ways to help

- **False positives and missed findings.** Use the [issue form](https://github.com/Katta041/asitis-agent-tools/issues/new/choose) and include the smallest file that shows the problem. These are the most useful reports we get, and they are treated as bugs.
- **Rule proposals.** Point to the vendor doc or spec the rule is based on, with one example that should be flagged and one that should not.
- **Vendor limit updates.** When Claude Code, Codex, Cursor, Gemini CLI or the Agent Skills spec changes a limit, update `packages/mcp/src/limits.ts` with the new number and its source link.
- **Code.** Issues labelled [`good first issue`](https://github.com/Katta041/asitis-agent-tools/labels/good%20first%20issue) are small and self-contained; [`help wanted`](https://github.com/Katta041/asitis-agent-tools/labels/help%20wanted) ones are larger. Comment on an issue before starting so two people do not do the same work.
- **Questions and patterns.** Use [Discussions](https://github.com/Katta041/asitis-agent-tools/discussions).

## Where things live

| Path | What it is |
|---|---|
| `packages/mcp/src/lint.ts` | The per-file lint checks |
| `packages/mcp/src/rules/` | The rule registry: every rule id with its category, default severity, summary, why and source doc |
| `packages/mcp/src/checks/` | Project-wide checks: drift between files, the opt-in skill folder scan, the opt-in agent config audit |
| `packages/mcp/src/scan.ts` | Linear-time scanners for comments, invisible characters and hidden text |
| `packages/mcp/src/limits.ts` | Vendor limits, each with its source |
| `packages/mcp/src/server.ts` | The MCP tools and their descriptions |
| `packages/mcp/src/cli/`, `packages/mcp/src/format/` | The `asitis` CLI and its text, JSON, SARIF and GitHub output |
| `packages/mcp/scripts/rule-docs/`, `docs/rules/` | Hand-written examples per rule, and the pages generated from them and the registry |
| `packages/mcp/test/` | Unit, adversarial input, security, protocol, CLI, Action and packaging tests |
| `plugins/asitis/` | The Claude Code plugin: commands, skill, guard hook and the pinned server and CLI builds |
| `action/`, `action.yml`, `.pre-commit-hooks.yaml` | The GitHub Action and the pre-commit hook, both running the pinned CLI |
| `test-fixtures/` | Byte-exact fixtures (see the rule below) |

## Setup

Node 22.13 or later.

```bash
npm ci
npm test
```

`npm test` typechecks, builds the bundle and runs the full suite (unit, adversarial input, security, stdio protocol, CLI, hook and packaging tests).

## Rules

- **Read-only stays read-only.** The server must not gain write, network or child-process code. A test scans `packages/mcp/src` for it.
- **Keep scanners linear.** New checks must pass the 10 MB adversarial inputs in `packages/mcp/test/dos.test.ts`.
- **Pin exact versions.** Dev dependencies use exact versions; there are no runtime dependencies and no install scripts.
- **Keep the plugin pin in sync.** After any change to `packages/mcp/src` or to dependencies, run `npm run sync-plugin` and commit the updated `plugins/asitis/server/` and `action/` files. A test fails if the vendored bundles differ from a fresh build.
- **Bump versions together.** `packages/mcp/package.json`, `packages/asitis/package.json` (its version and its `@asitis/mcp` pin), `packages/mcp/server.json`, `packages/mcp/src/version.ts`, `plugins/asitis/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` and the `@asitis/mcp@x.y.z` pins in both READMEs must agree; tests check them.
- **Fixtures are byte-exact.** Never open and save files under `test-fixtures/` in an editor. Add new fixtures with a script or `printf`, and use simulated content only.
- **Copy style.** No em-dashes and no emoji in code, comments or docs. A test checks every authored file.
- Errors a user can cause must be one clear line and a non-zero exit, not a stack trace.

## Adding a lint rule

1. Register the id in the right `packages/mcp/src/rules/*.meta.ts` file with its category, default severity, a `summary` under 100 characters, a `why` and the `source` URL of the vendor doc it rests on. `test/registry.test.ts` fails if code emits an unregistered id or a registered rule is never emitted.
2. Add the check: in `packages/mcp/src/lint.ts` if it looks at one file, or under `packages/mcp/src/checks/` if it compares files or needs the folder layout. Emit the rule id as a string literal, and write a message that says what is wrong and how to fix it, in one sentence.
3. Add a test with one input that should be flagged and one that should not. Most false positives come from the second case being missing.
4. Write `packages/mcp/scripts/rule-docs/<rule-id>.md` with a bad example, a good example and the fix, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. A test compares the generated pages with `docs/rules/`.
5. If the rule enforces a vendor limit, put the number in `limits.ts` with a link to the docs and the date you read them.
6. Run `npm test`, then `npm run sync-plugin`, and commit the updated plugin server and Action bundles.

Security rules (category `security` and every `sec-*` id) are never suppressible by an inline comment; that comes from the category.

## Releasing

Releases are cut by a maintainer. Since 0.4.11 they have been published from a maintainer's machine with `npm publish`, so those versions have no provenance attestation on npm. Versions 0.4.0 to 0.4.10 went out through the manual `release` workflow, which publishes `@asitis/mcp` with trusted publishing and provenance. The workflow runs in two jobs: one installs, tests and packs with read-only permissions, and the other, in the protected `npm` environment, checks the tarball's SHA-256 and publishes that file without installing anything.

Publish before merging. The README and the Codex and Cursor plugins pin the exact version, so a release that reaches `main` before npm has it breaks every new install. On the release pull request, once the tests are green:

1. Tag the head commit (`git tag -a vX.Y.Z`) and push the tag.
2. Publish `@asitis/mcp`, then `asitis`, from a clean clone of the tag. From a laptop that needs `npm publish --access public --provenance=false`, because npm can only sign provenance on a CI runner.
3. When npm lists both, re-run the `pinned versions are on npm` check. It's red until then.
4. Merge with a merge commit, so the tag stays on `main`, and create the GitHub release.
