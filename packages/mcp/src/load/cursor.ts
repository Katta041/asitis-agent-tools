// Cursor, now the Grok Build Agents Window: project rules, the legacy .cursorrules, AGENTS.md and
// CLAUDE.md, for the folder opened as the workspace (the start folder). The Grok Build Terminal UI
// reads differently and has its own model in grok.ts.
//
// Cursor rules docs (DOC.cursorRules, read 15 November 2026; rechecked 22 December 2026 at
// https://docs.grok.com/build/agents-window/rules, where cursor.com/docs/context/rules now
// redirects after Cursor became Grok Build): alwaysApply: true loads in every chat;
// globs attach the rule when a matching file is in context; a description alone lets the agent pull
// it in when relevant; neither means only when @-mentioned. AGENTS.md is supported in the project
// root and subfolders; a nested one applies when working with files in that folder. A plain .md file
// in .cursor/rules "is ignored in the Agents Window". The Cursor CLI changelog (DOC.cursorCliChangelog)
// used to say nested always-apply rules apply when the agent edits a file in that folder; on
// 22 December 2026 the Grok Build changelog it redirects to no longer has that entry, so that
// behaviour is now marked assumed.
// Rules help page (DOC.cursorRulesHelp, read 22 December 2026): "Grok Build reads CLAUDE.md files the
// same way it reads AGENTS.md", and they "are always applied to every conversation, regardless of any
// alwaysApply frontmatter setting". So the root CLAUDE.md is counted at launch; a nested one is listed
// like a nested AGENTS.md.
// Rechecked 28 December 2026: the rules page's pattern table says "*.ts" is "All .ts files in the root" and
// "**/*.ts" is "All .ts files in any directory", so a pattern without a slash is counted at the root only.

import type { LoadContext } from "./context.js";
import { dirOf, scopeOf, within, docTokens } from "./files.js";
import { patternList, rootOnly } from "./glob.js";
import { countMatches } from "./match.js";
import { behaviour, DOC } from "./sources.js";
import type { LoadPlan, LoadStep, SkippedFile } from "./types.js";

/** What Cursor's docs say of "*.py"; nobody has run it here, so the words name the docs. */
export const CURSOR_ROOT_ONLY = "in the root folder only, per Cursor's docs";
const TOOL = "cursor";
const truthy = (v: unknown): boolean => v === true || v === "true";

export async function planCursor(ctx: LoadContext, cwd: string): Promise<LoadPlan> {
  const steps: LoadStep[] = [];
  const skipped: SkippedFile[] = [];
  const primary = ctx.docs.filter((d) => d.file.root === ctx.sandbox.primary);
  const rules = primary.filter((d) => d.kind.kind === "cursor-rule" || d.kind.kind === "cursor-legacy");
  const later: LoadStep[] = [];
  for (const d of rules) {
    const scope = d.kind.kind === "cursor-legacy" ? dirOf(d.file.rel) : scopeOf(d.file.rel);
    const tokens = docTokens(d);
    if (!within(scope, cwd)) {
      skipped.push({ path: d.path, reason: within(cwd, scope) ? `rules in ${scope || "the project root"} apply when that folder is the workspace; this assumes Cursor reads rules from the opened folder and below` : `in ${scope}, which is not the opened folder or below it`, ...behaviour(TOOL, "outside-workspace", "assumed", DOC.cursorRules) });
      continue;
    }
    const nested = scope !== cwd;
    if (d.kind.kind === "cursor-legacy") {
      if (nested) {
        skipped.push({ path: d.path, reason: "legacy .cursorrules below the workspace root; Cursor reads it at the root only (it recommends .cursor/rules)", ...behaviour(TOOL, "legacy", "assumed", DOC.cursorRules) });
        continue;
      }
      steps.push({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope, counted: true, ...behaviour(TOOL, "legacy", "assumed", DOC.cursorRules), note: "always-applied rule" });
      continue;
    }
    const data = d.frontmatter.present ? d.frontmatter.data : null;
    const globs = data ? patternList(data["globs"]) : [];
    if (data && truthy(data["alwaysApply"])) {
      if (nested) later.push({ path: d.path, kind: "file", trigger: "on-read", when: `when Cursor edits a file in ${scope}`, tokens, scope, counted: false, ...behaviour(TOOL, "nested-always", "assumed", DOC.cursorRules), note: "nested always-applied rule" });
      else steps.push({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope, counted: true, ...behaviour(TOOL, "always", "documented", DOC.cursorRules), note: "always-applied rule" });
      continue;
    }
    if (globs.length) {
      const m = countMatches(ctx, globs, [scope, ""], "root");
      later.push({ path: d.path, kind: "file", trigger: "on-match", when: `when a file matching ${globs.slice(0, 5).join(", ")}${globs.length > 5 ? ", ..." : ""} is in context${scope ? ` (relative to ${scope})` : ""}`, patterns: globs, matches: m.count, tokens, scope, counted: false, ...behaviour(TOOL, "globs", "documented", DOC.cursorRules), note: globs.some(rootOnly) ? `rule with globs, a pattern without a slash ${CURSOR_ROOT_ONLY}` : "rule with globs" });
      continue;
    }
    const desc = data && typeof data["description"] === "string" && data["description"].trim();
    later.push({ path: d.path, kind: "file", trigger: "on-invoke", when: desc ? "when the agent decides it is relevant from its description" : "only when you @-mention it", tokens, scope, counted: false, ...behaviour(TOOL, desc ? "intelligent" : "manual", "documented", DOC.cursorRules), note: desc ? "rule applied by description" : "manual rule" });
  }
  for (const d of primary) {
    if (d.kind.kind !== "grok-rule" || !/(?:^|\/)\.cursor\/rules\/[^/]+$/.test(d.file.rel)) continue;
    skipped.push({ path: d.path, reason: "a plain .md file in .cursor/rules; the Agents Window reads only .mdc rules there (the Grok Build Terminal UI loads it)", ...behaviour(TOOL, "md-ignored", "documented", DOC.cursorRules) });
  }
  for (const d of primary) {
    if (d.kind.kind !== "claude-md" || !d.file.rel.endsWith("CLAUDE.md") || d.file.rel.endsWith("CLAUDE.local.md")) continue;
    const dir = dirOf(d.file.rel);
    if (dir === ".claude" || dir.endsWith("/.claude")) continue;
    const tokens = docTokens(d);
    if (dir === cwd) steps.push({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope: dir, counted: true, ...behaviour(TOOL, "claude-md-root", "documented", DOC.cursorRulesHelp), note: "CLAUDE.md, always applied to every conversation" });
    else if (within(dir, cwd)) later.push({ path: d.path, kind: "file", trigger: "on-read", when: `when Cursor works with files in ${dir}`, tokens, scope: dir, counted: false, ...behaviour(TOOL, "claude-md-nested", "documented", DOC.cursorRulesHelp), note: "nested CLAUDE.md, read like a nested AGENTS.md" });
    else skipped.push({ path: d.path, reason: `in ${dir || "the project root"}, outside the opened folder`, ...behaviour(TOOL, "outside-workspace", "assumed", DOC.cursorRules) });
  }
  for (const d of primary) {
    if (!d.file.rel.endsWith("AGENTS.md") || d.file.rel.endsWith("/.claude/AGENTS.md") || d.file.rel === ".claude/AGENTS.md") continue;
    const dir = dirOf(d.file.rel);
    const tokens = docTokens(d);
    if (dir === cwd) {
      // Listed, not counted: the docs say AGENTS.md in the root is supported, not that it is always in context.
      steps.push({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope: dir, counted: false, ...behaviour(TOOL, "agents-root", "assumed", DOC.cursorRules), note: "AGENTS.md in the workspace root; the docs do not say it is always in context, so it is not in the total" });
    } else if (within(dir, cwd)) {
      later.push({ path: d.path, kind: "file", trigger: "on-read", when: `when Cursor works with files in ${dir}`, tokens, scope: dir, counted: false, ...behaviour(TOOL, "agents-nested", "documented", DOC.cursorRules), note: "nested AGENTS.md" });
    } else {
      skipped.push({ path: d.path, reason: `in ${dir || "the project root"}, outside the opened folder`, ...behaviour(TOOL, "outside-workspace", "assumed", DOC.cursorRules) });
    }
  }
  steps.push(...later);
  const notes = ["This is Grok Build's Agents Window (the Cursor app). User rules, team rules and its own settings are not visible here. The opened folder is taken as the workspace root."];
  return { tool: TOOL, cwd, steps, skipped, warnings: [], notes };
}
