# asitis rules

One page per rule: what it catches, why it matters, a bad and a good example, how to fix it, how to suppress or configure it, and the vendor page or incident it rests on. 131 rules are active in this build. Each finding in `asitis lint --format sarif` links to its page as `https://github.com/Katta041/asitis-agent-tools/blob/main/docs/rules/<rule-id>.md`.

Severity is the default; `.asitisrc.json` can change it. Where it says "depends on location" or "varies", the rule reports some findings at a lower severity (a note in a README, a note for a CLAUDE.md just over 200 lines); the rule page says when. Security rules can be turned off in `.asitisrc.json` or in a baseline, never with a comment in the file.

## Format and vendor rules

The file is not read the way its author expects: frontmatter, required fields, values a tool rejects, links and imports that go nowhere, bytes that are not UTF-8.

| Rule | Severity | What it catches |
|---|---|---|
| [frontmatter-not-line-1](frontmatter-not-line-1.md) | error | Frontmatter does not start on line 1 |
| [frontmatter-bom](frontmatter-bom.md) | warning, varies | A byte order mark comes before the frontmatter |
| [frontmatter-unclosed](frontmatter-unclosed.md) | error | Frontmatter opens with --- and never closes |
| [frontmatter-yaml](frontmatter-yaml.md) | error, varies | Frontmatter is not valid YAML |
| [frontmatter-not-mapping](frontmatter-not-mapping.md) | error | Frontmatter is valid YAML but not a key: value mapping |
| [frontmatter-too-large](frontmatter-too-large.md) | error | Frontmatter is too large to parse safely |
| [frontmatter-value-cut](frontmatter-value-cut.md) | warning | An unquoted value is cut short at " #" |
| [missing-frontmatter](missing-frontmatter.md) | error | A file that needs frontmatter has none |
| [missing-name](missing-name.md) | error, varies | Required name field is missing |
| [missing-description](missing-description.md) | error, varies | Required description field is missing |
| [field-type](field-type.md) | error | A frontmatter field has the wrong type or a value the tool does not know |
| [name-too-long](name-too-long.md) | error | Skill name is longer than 64 characters |
| [name-format](name-format.md) | error, varies | Skill name is not lowercase letters, digits and single hyphens |
| [name-dir-mismatch](name-dir-mismatch.md) | warning | Skill name does not match its folder name |
| [name-reserved-word](name-reserved-word.md) | note | Skill name contains anthropic or claude |
| [xml-tag](xml-tag.md) | warning, varies | Skill name or description contains an XML tag |
| [description-too-long](description-too-long.md) | error | Skill description is longer than 1,024 characters |
| [compatibility-too-long](compatibility-too-long.md) | warning, varies | compatibility is longer than 500 characters |
| [unknown-key](unknown-key.md) | note | A frontmatter key the reading tool ignores |
| [memory-type](memory-type.md) | warning | Memory file type is not user, feedback, project or reference |
| [never-applied](never-applied.md) | warning, varies | A Cursor rule or Kiro steering file has nothing that makes it load |
| [missing-applyTo](missing-applyTo.md) | warning | Copilot instructions file has neither applyTo nor description |
| [encoding](encoding.md) | warning | File is not UTF-8 |
| [invalid-utf8](invalid-utf8.md) | warning | File contains invalid UTF-8 bytes |
| [nul-bytes](nul-bytes.md) | warning | File contains NUL bytes |
| [mixed-eol](mixed-eol.md) | note | File mixes CRLF, LF or CR line endings |
| [broken-link](broken-link.md) | warning, varies | Relative link or anchor points to nothing |
| [broken-import](broken-import.md) | warning | An @import or a Kiro #[[file:]] reference names a file that does not exist |
| [link-outside-root](link-outside-root.md) | note | Link points outside the project and was not checked |
| [import-outside-root](import-outside-root.md) | warning, varies | An @import or a Kiro file reference reaches outside the project |
| [stale-path](stale-path.md) | warning, varies | A path in backticks names a file or folder that is not in the repository |
| [dead-command](dead-command.md) | warning, varies | npm, pnpm, yarn, bun or make command runs a script or target that is not defined |
| [orphan-memory](orphan-memory.md) | warning | Memory topic file is not linked from MEMORY.md |
| [trailing-whitespace](trailing-whitespace.md) | note | Lines end in spaces or tabs that change nothing when rendered |
| [final-newline](final-newline.md) | note | File with line breaks does not end with one |
| [skill-filename-case](skill-filename-case.md) | warning | SKILL.md is not spelled in upper case |
| [skill-shadowed-command](skill-shadowed-command.md) | warning | A .claude/commands file has the same name as a skill, so the command never runs |
| [empty-instructions](empty-instructions.md) | note | Instruction file is empty or whitespace |
| [plugin-claude-md-ignored](plugin-claude-md-ignored.md) | warning | CLAUDE.md at a plugin root |
| [cursor-rule-md-ignored](cursor-rule-md-ignored.md) | warning | Plain .md file in .cursor/rules: Agents Window ignores it, Terminal UI always loads it |
| [cursor-legacy-deprecated](cursor-legacy-deprecated.md) | note | .cursorrules is the legacy format |
| [prompt-mode-deprecated](prompt-mode-deprecated.md) | note | Prompt file uses mode |
| [chatmode-renamed](chatmode-renamed.md) | note | *.chatmode.md file |
| [custom-agent-github-ignored](custom-agent-github-ignored.md) | note | handoffs, agents, argument-hint or advancedOptions in a custom agent |
| [skill-description-vague](skill-description-vague.md) | note | Skill description is a placeholder or says nothing specific about what the skill does |
| [skill-description-person](skill-description-person.md) | note | Skill description speaks as the skill ("I can help you") instead of in third person |
| [skill-description-overlap](skill-description-overlap.md) | note, varies | Two skills that load together have descriptions that share most of their key words |
| [skill-file-missing](skill-file-missing.md) | warning | A skill links to or runs a bundled file that is not in the skill's folder |
| [skill-not-in-folder](skill-not-in-folder.md) | warning | A loose .md file in a skills folder, which no tool loads as a skill |
| [mdc-outside-rules](mdc-outside-rules.md) | warning, depends on location | A .mdc rule file outside .cursor/rules, where Grok Build (formerly Cursor) doesn't read it |
| [instructions-suffix-missing](instructions-suffix-missing.md) | warning | A file in .github/instructions without the .instructions.md suffix, which Copilot skips |
| [prompt-suffix-missing](prompt-suffix-missing.md) | note | A file in .github/prompts without the .prompt.md suffix, which VS Code doesn't list as a prompt |
| [steering-file-case](steering-file-case.md) | warning | A root instruction file with the wrong case (agents.md, claude.md), missed on Linux |
| [skill-field-ignored](skill-field-ignored.md) | warning, varies | disable-model-invocation in a skill that Codex, Cline or Gemini CLI loads too and ignores it |
| [review-md-links](review-md-links.md) | error | REVIEW.md and its includes have more than 64 Markdown links, so Code Review skips it |
| [review-md-include](review-md-include.md) | warning | An @ include in REVIEW.md that Code Review leaves as plain text or skips |
| [review-md-skipped-dir](review-md-skipped-dir.md) | warning | A REVIEW.md in a test, example, vendor or generated folder, which Code Review never reads |
| [review-md-not-root](review-md-not-root.md) | warning | .claude/REVIEW.md with no root REVIEW.md: it only covers changes under .claude/ |

## Context budget

The file costs more context than it earns, or more than the tool will read.

| Rule | Severity | What it catches |
|---|---|---|
| [description-truncated](description-truncated.md) | warning | description plus when_to_use is cut in the skill listing |
| [length](length.md) | warning, varies | File is longer than the vendor recommends or reads |
| [body-tokens](body-tokens.md) | warning, varies | SKILL.md body is over about 5,000 tokens |
| [context-cost](context-cost.md) | note | Over 5,000 tokens load every session from this file |
| [duplicate-rule](duplicate-rule.md) | warning, varies | The same rule appears twice in one file |
| [duplicate-across-files](duplicate-across-files.md) | warning | The same rule is in two files one tool loads every session |
| [codex-chain-over-budget](codex-chain-over-budget.md) | warning | AGENTS.md files from the root down exceed Codex's 32 KiB |
| [skill-listing-budget](skill-listing-budget.md) | note | Skill descriptions that load together are longer than Claude Code's skill listing budget |
| [review-md-size](review-md-size.md) | warning | REVIEW.md plus its includes reach 150,000 bytes, so an include is skipped whole |
| [kiro-steering-size](kiro-steering-size.md) | warning | Always-included Kiro steering over 40,000 characters in one file or 100,000 in all |

## Security

Content a reviewer does not see but an agent does, and other signs of a steering file that was tampered with. These rules can be turned off in `.asitisrc.json` or a baseline, never with a comment in the file.

| Rule | Severity | What it catches |
|---|---|---|
| [invisible-char](invisible-char.md) | error, varies | Invisible Unicode characters |
| [bidi-control](bidi-control.md) | error | Bidirectional control characters |
| [hidden-instruction](hidden-instruction.md) | error | Hidden comment that reads like an instruction to the agent |
| [hidden-comment](hidden-comment.md) | note | Comments hidden in rendered views |
| [hidden-styled-text](hidden-styled-text.md) | warning | Inline style or the hidden attribute hides text |
| [unclosed-comment](unclosed-comment.md) | warning | HTML comment never closes |
| [unlinted-steering-target](unlinted-steering-target.md) | error, varies | A steering file or import loads a file AsItIs could not lint |
| [unsafe-path](unsafe-path.md) | warning | File path contains control, bidi or invisible characters |
| [sec-remote-exec](sec-remote-exec.md) | error, depends on location | Downloads code and runs it (curl or wget piped to a shell, and similar) |
| [sec-encoded-blob](sec-encoded-blob.md) | warning, depends on location | Decodes base64 or hex and runs the result, or hides a command in an encoding |
| [sec-secret-egress](sec-secret-egress.md) | error, depends on location | Reads a secret and sends data over the network in the same script or block |
| [sec-skill-network](sec-skill-network.md) | note | Skill script makes network calls |
| [sec-skill-allowed-tools](sec-skill-allowed-tools.md) | warning | allowed-tools grants unscoped Bash, all tools, any interpreter or unscoped WebFetch |
| [sec-skill-binary](sec-skill-binary.md) | warning | Executable binary inside a skill folder |
| [sec-safety-off](sec-safety-off.md) | warning, depends on location | Turns off the agent's permission checks |
| [sec-skill-arg-injection](sec-skill-arg-injection.md) | warning | Skill argument is pasted into a !`command` that runs when the skill loads |
| [sec-script-instruction](sec-script-instruction.md) | warning | A script's comment or string gives the agent covert instructions |
| [sec-script-invisible](sec-script-invisible.md) | warning | Invisible or bidirectional characters in a skill script |
| [sec-hook-config](sec-hook-config.md) | error, varies | Project hook or settings command fetches remote code, calls the network or redirects the API |
| [sec-permission-allow](sec-permission-allow.md) | error, varies | Allow rule or trust flag skips the prompt for any shell command, network tool or interpreter |
| [sec-permission-mode](sec-permission-mode.md) | warning | Settings turn on bypassPermissions or skip its confirmation |
| [sec-no-secret-deny](sec-no-secret-deny.md) | note | The folder has a .env file but no permissions.deny rule keeps Claude Code out of it |
| [sec-mcp-launcher](sec-mcp-launcher.md) | warning | MCP server runs an unpinned package or image, a downloaded script, or connects over plain http |
| [sec-mcp-inline-secret](sec-mcp-inline-secret.md) | error | A key or token is written in plain text in an MCP server or settings env block |
| [secret-in-permission-rule](secret-in-permission-rule.md) | error | A password, token or key is written into a permission rule |
| [local-agent-file-not-ignored](local-agent-file-not-ignored.md) | warning, varies | A local-only agent file is in the repo and no .gitignore covers it |
| [agent-transcript-in-repo](agent-transcript-in-repo.md) | warning, varies | Agent session transcripts or copied agent state are in the repo |
| [sec-nested-override](sec-nested-override.md) | warning | A subfolder instruction file tells the agent to ignore the files above it |
| [secret-in-steering](secret-in-steering.md) | error | Steering file contains something shaped like an API key or private key |

## Drift

Two instructions, in one file or across files, disagree.

| Rule | Severity | What it catches |
|---|---|---|
| [contradiction](contradiction.md) | warning | Two lines in one file say opposite things |
| [agents-md-shadowed](agents-md-shadowed.md) | warning | Claude Code reads CLAUDE.md here and skips AGENTS.md |
| [claude-local-hides-agents-md](claude-local-hides-agents-md.md) | warning | A CLAUDE.local.md switches off the AGENTS.md fallback |
| [agents-md-unread-variant](agents-md-unread-variant.md) | note | AGENTS.override.md, AGENTS.local.md or .agents/*.md is read by some agents only, or by none |
| [cross-file-contradiction](cross-file-contradiction.md) | warning | Two files loaded for the same agent, or mirrored for different agents, contradict |
| [instruction-drift](instruction-drift.md) | note | Mirrored instruction files share most rules but not all |
| [path-rule-matches-nothing](path-rule-matches-nothing.md) | warning, varies | A rule's paths, globs, applyTo or fileMatchPattern match no file in the project |
| [nested-duplicate](nested-duplicate.md) | note | A subfolder instruction file repeats rules from the file above it |
| [nested-contradiction](nested-contradiction.md) | note | A subfolder instruction file says the opposite of the file above it |

## Configuration

Problems in asitis's own configuration and suppression comments.

| Rule | Severity | What it catches |
|---|---|---|
| [suppression-not-allowed](suppression-not-allowed.md) | warning | Inline suppression of a security rule |
| [unknown-suppression](unknown-suppression.md) | warning | asitis-disable names a rule that does not exist, or no rule at all |
| [unused-suppression](unused-suppression.md) | note | asitis-disable comment suppresses nothing |
| [config-json-invalid](config-json-invalid.md) | error | Agent config file is not valid JSON |
| [hook-event-unknown](hook-event-unknown.md) | warning | Hook event name is not a documented event |
| [claude-tool-name-unknown](claude-tool-name-unknown.md) | warning, varies | A name in a hook matcher, tools list, allowed-tools or permission rule is not a Claude Code tool |
| [claude-hook-shape](claude-hook-shape.md) | error, varies | A hooks block in a shape Claude Code skips, or that stops the whole settings file loading |
| [hook-script-missing](hook-script-missing.md) | warning, varies | A hook command runs a script that is not in the repo or plugin |
| [hook-script-not-executable](hook-script-not-executable.md) | warning, varies | A hook command runs a script directly that does not have the execute bit |
| [claude-settings-key-ignored](claude-settings-key-ignored.md) | note, varies | A settings.json key Claude Code does not read here: unknown, misplaced, deprecated or wrong scope |
| [claude-permission-rule-dead](claude-permission-rule-dead.md) | warning | A permission rule that is skipped, never matches or covers less than it seems to |
| [agent-name-duplicate](agent-name-duplicate.md) | warning | Two different subagents in one .claude/agents folder share a name, so one is never loaded |
| [agent-skill-missing](agent-skill-missing.md) | note | A subagent's skills list names a skill this repo does not have |
| [mcp-root-key](mcp-root-key.md) | warning, varies | MCP servers are under a top-level key this tool does not read |
| [mcp-server-invalid](mcp-server-invalid.md) | warning | An MCP server entry the tool skips or can't start |
| [mcp-variable-literal](mcp-variable-literal.md) | warning, varies | An MCP config uses a variable form this tool passes on as plain text |
| [mcp-config-unread](mcp-config-unread.md) | warning, varies | An MCP config in .claude/, where Claude Code does not look |
| [plugin-source-missing](plugin-source-missing.md) | error, varies | A marketplace entry points at a folder that isn't in the repo, or in a form that can't install |
| [plugin-path-missing](plugin-path-missing.md) | warning, varies | A skills, commands, agents, hooks or mcpServers path in a plugin manifest doesn't load |
| [plugin-component-misplaced](plugin-component-misplaced.md) | warning | Skills, commands, agents or hooks inside .claude-plugin/, where they are not loaded |
| [plugin-loads-nothing](plugin-loads-nothing.md) | warning | A plugin with nothing in it that Claude Code loads |
| [plugin-skill-too-deep](plugin-skill-too-deep.md) | warning | A plugin whose skills all sit more than one folder below skills/, so none load |
| [plugin-script-path](plugin-script-path.md) | warning | A plugin hook or MCP server runs its script by a path that breaks once installed |
| [plugin-script-missing](plugin-script-missing.md) | warning | A plugin's MCP server or hook uses a ${CLAUDE_PLUGIN_ROOT} file that isn't in the plugin |
| [plugin-name-mismatch](plugin-name-mismatch.md) | note | A marketplace entry and the plugin's own plugin.json use different names |

---

Generated by `packages/mcp/scripts/gen-rule-docs.mjs` from the rule registry. Rules whose status is still planned have no page. To add or change a page, edit `packages/mcp/src/rules/*.meta.ts` or `packages/mcp/scripts/rule-docs/<rule-id>.md`, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`.
