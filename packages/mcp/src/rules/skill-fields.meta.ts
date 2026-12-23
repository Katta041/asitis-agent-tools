// Skill frontmatter that works in one tool and does nothing in another tool that loads the same
// SKILL.md. checks/skill-fields.ts emits it from the table in skill-fields.ts, which has the sources.

import { rule, type RuleMeta } from "./types.js";

export const SKILL_FIELD_RULES: RuleMeta[] = [
  rule({
    id: "skill-field-ignored",
    category: "format",
    defaultSeverity: "warning",
    scope: "project",
    summary: "disable-model-invocation in a skill that Codex, Cline or Gemini CLI loads too and ignores it",
    why: "Codex, Cline and Gemini CLI don't read disable-model-invocation, so they offer the model a skill its author marked manual-only: a deploy or release skill can start without anyone asking for it. Codex takes the same setting from agents/openai.yaml in the skill's folder.",
    source: "https://learn.chatgpt.com/docs/build-skills",
    severityVaries: "warning; a note when only Gemini CLI ignores it, since Gemini CLI asks you before it activates a skill",
  }),
];
