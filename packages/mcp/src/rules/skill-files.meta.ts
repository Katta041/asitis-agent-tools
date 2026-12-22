// skill-file-missing (0.4.14), emitted by lint.ts checkLinks for SKILL.md links and by
// checks/skill-files.ts for runs and for links in the pages SKILL.md links to. Source: Claude Code
// skills docs, "Add supporting files", read 23 December 2026, and a claude -p test with Claude Code
// 2.1.355 the same day (see the top of checks/skill-files.ts).

import { rule, SRC, type RuleMeta } from "./types.js";

export const SKILL_FILE_RULES: RuleMeta[] = [
  rule({ id: "skill-file-missing", category: "format", defaultSeverity: "warning", scope: "project", summary: "A skill links to or runs a bundled file that is not in the skill's folder", why: "Claude Code skills keep reference pages and scripts next to SKILL.md and Claude reads or runs them from there. When one was never copied in, the agent following the skill gets \"No such file or directory\" or carries on without the reference.", source: SRC.skills }),
];
