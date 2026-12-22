// REVIEW.md and Kiro steering size rules, added 23 December 2026. checks/review-md.ts emits them.
//
// Code Review docs, "Include other files in REVIEW.md", "Include a skill file" and "When a
// subdirectory REVIEW.md doesn't apply" (read 23 December 2026): https://code.claude.com/docs/en/code-review-customize
// Kiro steering docs, "Always included" (page updated 21 December 2026): https://kiro.dev/docs/steering/

import { rule, type RuleMeta } from "./types.js";

const REVIEW_DOC = "https://code.claude.com/docs/en/code-review-customize";

export const REVIEW_MD_RULES: RuleMeta[] = [
  rule({
    id: "review-md-links",
    category: "format",
    defaultSeverity: "error",
    scope: "project",
    summary: "REVIEW.md and its includes have more than 64 Markdown links, so Code Review skips it",
    why: "Code Review counts the Markdown links in the root REVIEW.md and the files it includes. Past 64 it skips the whole root REVIEW.md, not only the includes. Links to http, https and mailto addresses, # anchors and links in an included skill don't count. A subfolder REVIEW.md with more than 64 is skipped too.",
    source: REVIEW_DOC,
  }),
  rule({
    id: "review-md-include",
    category: "format",
    defaultSeverity: "warning",
    scope: "project",
    summary: "An @ include in REVIEW.md that Code Review leaves as plain text or skips",
    why: "Code Review includes a file only from a line in the root REVIEW.md that holds just @ and a file name beside REVIEW.md, spelt with the exact case and no spaces, at most eight files and one level deep. A skill include must be .claude/skills/<folder>/SKILL.md, a regular file of 30,000 bytes or less. Other @ lines stay in the text.",
    source: REVIEW_DOC,
  }),
  rule({
    id: "review-md-size",
    category: "budget",
    defaultSeverity: "warning",
    scope: "project",
    summary: "REVIEW.md plus its includes reach 150,000 bytes, so an include is skipped whole",
    why: "Code Review keeps REVIEW.md and the files it includes under 150,000 bytes combined. A file that would reach the limit is skipped whole, not cut short.",
    source: REVIEW_DOC,
  }),
  rule({
    id: "review-md-skipped-dir",
    category: "format",
    defaultSeverity: "warning",
    scope: "project",
    summary: "A REVIEW.md in a test, example, vendor or generated folder, which Code Review never reads",
    why: "Code Review skips a REVIEW.md in or below a folder named test, tests, fixtures, examples, generated, vendor, third_party, deps and the other names its docs list, at any depth, ignoring case. Reported only when the repo has a REVIEW.md that Code Review does read and none of its REVIEW.md files has frontmatter (a sign another reviewer reads them), so a fixture in a repo that doesn't use Code Review stays quiet.",
    source: REVIEW_DOC,
  }),
  rule({
    id: "review-md-not-root",
    category: "format",
    defaultSeverity: "warning",
    scope: "project",
    summary: ".claude/REVIEW.md with no root REVIEW.md: it only covers changes under .claude/",
    why: "Code Review's whole-repo file is REVIEW.md at the repository root. A REVIEW.md in .claude/ is a subfolder file: it adds checks only for changes under .claude/, and only when the default branch is protected.",
    source: REVIEW_DOC,
  }),
  rule({
    id: "kiro-steering-size",
    category: "budget",
    defaultSeverity: "warning",
    scope: "project",
    summary: "Always-included Kiro steering over 40,000 characters in one file or 100,000 in all",
    why: "Kiro IDE, Kiro for VS Code and a Kiro CLI V3 session warn when one always-included steering file you wrote is over 40,000 characters, or all of them together are over 100,000. Every always-included file goes into every request. AsItIs counts the .kiro/steering files at the project root with inclusion: always or no inclusion; AGENTS.md is left out, since the Kiro docs don't say it counts.",
    source: "https://kiro.dev/docs/steering/",
  }),
];
