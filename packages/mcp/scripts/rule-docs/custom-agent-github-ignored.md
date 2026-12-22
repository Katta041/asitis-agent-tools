## Catches
`handoffs`, `agents`, `argument-hint` or `advancedOptions` in a custom agent (`*.agent.md`, or a file in `.github/agents/`). VS Code's custom agent file reference (dated 15 Dec 2026) says its Copilot harness, the default, "doesn't accept handoffs, agents, argument-hint, or advancedOptions". Only the Local harness reads them, and it "is deprecated and will be removed in February 2027" ([VS Code reference](https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference)). GitHub's custom agents reference says Copilot on GitHub.com ignores `argument-hint` and `handoffs` ([GitHub docs](https://docs.github.com/en/copilot/reference/custom-agents-configuration)).

VS Code has an experimental Agent Host handoffs setting (`chat.agentHost.handoffs.enabled`) that translates `handoffs` frontmatter; the message says so when `handoffs` is there. It is a note because the file still works where the Local harness runs it.

## Bad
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

## Good
```markdown
---
name: planner
description: Plans a change before anyone writes code
---

Write a step-by-step plan. When the plan is done, tell the user to switch to the builder agent.
```

## Fix
Move what the fields did into the agent's instructions, or keep them only while your team still runs VS Code's Local harness.
