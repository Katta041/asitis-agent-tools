# custom-agent-github-ignored

| Category | Severity | Decided from | Fix offered | Inline suppression |
|---|---|---|---|---|
| format | note | one file | no | yes |

## What it catches

handoffs, agents, argument-hint or advancedOptions in a custom agent.

`handoffs`, `agents`, `argument-hint` or `advancedOptions` in a custom agent (`*.agent.md`, or a file in `.github/agents/`). VS Code's custom agent file reference (dated 15 Dec 2026) says its Copilot harness, the default, "doesn't accept handoffs, agents, argument-hint, or advancedOptions". Only the Local harness reads them, and it "is deprecated and will be removed in February 2027" ([VS Code reference](https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference)). GitHub's custom agents reference says Copilot on GitHub.com ignores `argument-hint` and `handoffs` ([GitHub docs](https://docs.github.com/en/copilot/reference/custom-agents-configuration)).

VS Code has an experimental Agent Host handoffs setting (`chat.agentHost.handoffs.enabled`) that translates `handoffs` frontmatter; the message says so when `handoffs` is there. It is a note because the file still works where the Local harness runs it.

## Why it matters

VS Code's Copilot harness, its default, doesn't accept these fields, and Copilot on GitHub.com ignores argument-hint and handoffs. Only VS Code's Local harness reads them, and it is deprecated and goes away in February 2027.

## Bad example

```markdown
---
name: planner
description: Plans a change before anyone writes code
argument-hint: the feature to plan
handoffs:
  - label: Start building
    agent: builder
---

Write a step-by-step plan.
```

## Good example

```markdown
---
name: planner
description: Plans a change before anyone writes code
---

Write a step-by-step plan. When the plan is done, tell the user to switch to the builder agent.
```

## How to fix

Move what the fields did into the agent's instructions, or keep them only while your team still runs VS Code's Local harness.

## Suppress or configure

For one finding, put a comment on the line above it. The reason after `--` is optional but worth writing:

```markdown
<!-- asitis-disable-next-line custom-agent-github-ignored -- why this one is fine -->
```

For a whole file:

```markdown
<!-- asitis-disable-file custom-agent-github-ignored -- why this file is an exception -->
```

For every file, turn it off or change its severity in `.asitisrc.json`:

```json
{ "rules": { "custom-agent-github-ignored": "off" } }
```

A `.asitisrc.json` `overrides` entry limits a change to some paths, and a baseline (`asitis lint --format json --write-baseline`) accepts today's findings so only new ones fail the build.

## Source

[code.visualstudio.com](https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference), read on 14 October 2026.

---

Generated from the rule registry (`packages/mcp/src/rules/`) and `packages/mcp/scripts/rule-docs/custom-agent-github-ignored.md` by `scripts/gen-rule-docs.mjs`. Edit those, not this file, then run `node scripts/gen-rule-docs.mjs` from `packages/mcp`. Other rules: [index](README.md).
