// Grok Build Terminal UI (the terminal product Cursor's CLI became when Cursor was renamed Grok
// Build on 30 November 2026): project rules for a session started in a folder.
//
// Grok Build docs, read 22 December 2026:
// - https://docs.grok.com/build/features/project-rules (DOC.grokProjectRules): rules load from every
//   folder from the repo root down to the working folder, or only the working folder outside a git
//   repository. In each folder Grok reads AGENTS.md, Agents.md, AGENT.md, CLAUDE.md, Claude.md and
//   CLAUDE.local.md, plus every *.md in .grok/rules/. The plain *.md files directly in .claude/rules/
//   and .cursor/rules/ load in every session "for compatibility", with frontmatter such as globs or
//   alwaysApply "stripped rather than applied"; nested subfolders are not searched. .mdc rules
//   directly in .cursor/rules/ load too: alwaysApply: true in full, globs or a description as a
//   pointer to the file. Files ignored by .gitignore are skipped. "Files are loaded in full, with no
//   size cap."
// - https://docs.grok.com/build/agents-window/rules (DOC.cursorRules), "How rules differ on the two
//   surfaces": in the Terminal UI .mdc rules are read "except in subfolders", and manual ones
//   (no alwaysApply, globs or description) "don't load".
// Global rules in ~/.grok/ and --rules text are not visible here. Nothing here has been checked
// with a canary run yet.

import { approxTokens } from "../tokens.js";
import type { LoadContext } from "./context.js";
import { chainTo, dirOf, gitRootOf, join, within } from "./files.js";
import { patternList } from "./glob.js";
import { behaviour, DOC } from "./sources.js";
import type { LoadPlan, LoadStep, SkippedFile } from "./types.js";

const TOOL = "grok-tui";
const truthy = (v: unknown): boolean => v === true || v === "true";

/** The instruction file names the Terminal UI reads in each folder, in the order the docs list them. */
export const GROK_FILE_NAMES = ["AGENTS.md", "Agents.md", "AGENT.md", "CLAUDE.md", "Claude.md", "CLAUDE.local.md"] as const;

/** The rule folders the Terminal UI reads, with the files it takes from each. */
const RULE_DIRS = [
  { dir: ".grok/rules", mdc: false, why: "rule" },
  { dir: ".claude/rules", mdc: false, why: "Claude Code rule, read for compatibility" },
  { dir: ".cursor/rules", mdc: true, why: "plain .md in .cursor/rules, read for compatibility" },
] as const;

export async function planGrokTui(ctx: LoadContext, cwd: string): Promise<LoadPlan> {
  const { files } = ctx;
  const steps: LoadStep[] = [];
  const later: LoadStep[] = [];
  const skipped: SkippedFile[] = [];
  const notes: string[] = ["Global rules in ~/.grok/ and --rules text are not visible here. Files your .gitignore covers are skipped by Grok but not by this list, except that CLAUDE.local.md is left out of the total."];
  const git = await gitRootOf(files, cwd);
  const top = git ?? "";
  if (git === null) notes.push("No .git folder at or above the start folder inside the project, so this assumes the project folder is the repository root. Outside a Git repository Grok reads only the start folder.");
  const rootBasis = git === null ? "assumed" : "documented";
  const seen = new Set<string>();

  for (const d of chainTo(cwd)) {
    if (!within(d, top)) continue;
    for (const name of GROK_FILE_NAMES) {
      const doc = await files.docIn(d, name);
      if (!doc || seen.has(doc.file.real)) continue;
      seen.add(doc.file.real);
      const local = name === "CLAUDE.local.md";
      steps.push({
        path: doc.path,
        kind: "file",
        trigger: "launch",
        when: "at launch",
        tokens: approxTokens(doc.text),
        scope: d,
        counted: !local,
        ...behaviour(TOOL, "instruction-files", rootBasis, DOC.grokProjectRules),
        note: local ? "CLAUDE.local.md; Grok skips it when .gitignore covers it, the usual setup, so it is not in the total" : `${name} in ${d || "the project root"}`,
      });
    }
    for (const r of RULE_DIRS) {
      const dir = join(d, r.dir);
      const list = await files.list(dir);
      if (!list) continue;
      for (const [name, type] of [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
        const rel = join(dir, name);
        if (type === "dir") {
          skipped.push({ path: `${rel}/`, reason: `the Terminal UI does not search subfolders of ${r.dir}`, ...behaviour(TOOL, "no-subfolders", "documented", DOC.grokProjectRules) });
          continue;
        }
        if (type !== "file" && type !== "symlink") continue;
        const lower = name.toLowerCase();
        if (lower.endsWith(".md")) {
          const doc = await files.doc(rel);
          if (!doc || seen.has(doc.file.real)) continue;
          seen.add(doc.file.real);
          const fm = doc.frontmatter.present ? doc.frontmatter.data : null;
          const keys = fm ? Object.keys(fm) : [];
          steps.push({
            path: doc.path,
            kind: "file",
            trigger: "launch",
            when: "at launch",
            tokens: approxTokens(doc.text),
            scope: d,
            counted: true,
            ...behaviour(TOOL, "plain-md-rules", rootBasis, DOC.grokProjectRules),
            note: `${r.why}; loads in full${keys.length ? `, its frontmatter (${keys.slice(0, 3).join(", ")}) stripped, not applied` : ""}`,
          });
          continue;
        }
        if (!r.mdc || !lower.endsWith(".mdc")) continue;
        const doc = await files.doc(rel);
        if (!doc || seen.has(doc.file.real)) continue;
        seen.add(doc.file.real);
        const data = doc.frontmatter.present ? doc.frontmatter.data : null;
        const tokens = approxTokens(doc.text);
        if (data && truthy(data["alwaysApply"])) {
          steps.push({ path: doc.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope: d, counted: true, ...behaviour(TOOL, "mdc-always", rootBasis, DOC.grokProjectRules), note: "always-applied .mdc rule, loaded in full" });
          continue;
        }
        const globs = data ? patternList(data["globs"]) : [];
        const desc = data && typeof data["description"] === "string" && data["description"].trim();
        if (globs.length || desc) {
          later.push({ path: doc.path, kind: "file", trigger: "on-invoke", when: "a pointer to the file loads at launch; the agent reads the rule when it needs it", tokens, scope: d, counted: false, ...behaviour(TOOL, "mdc-pointer", "documented", DOC.grokProjectRules), note: `.mdc rule with ${globs.length ? "globs" : "a description"}, loaded as a pointer` });
          continue;
        }
        skipped.push({ path: doc.path, reason: "a manual .mdc rule (no alwaysApply, globs or description); the Terminal UI does not load these", ...behaviour(TOOL, "mdc-manual", "documented", DOC.cursorRules) });
      }
    }
  }

  // Instruction files below the start folder, or beside it, never load in a session started here.
  const primary = ctx.docs.filter((x) => x.file.root === ctx.sandbox.primary);
  for (const doc of primary) {
    if (seen.has(doc.file.real)) continue;
    const base = doc.file.rel.slice(doc.file.rel.lastIndexOf("/") + 1);
    if (!(GROK_FILE_NAMES as readonly string[]).includes(base)) continue;
    const dir = dirOf(doc.file.rel);
    if (dir === ".claude" || dir.endsWith("/.claude")) {
      if (base === "CLAUDE.md") skipped.push({ path: doc.path, reason: "the Terminal UI reads CLAUDE.md in a folder itself, not in its .claude folder", ...behaviour(TOOL, "dot-claude", "assumed", DOC.grokProjectRules) });
      continue;
    }
    if (within(dir, cwd) && dir !== cwd) skipped.push({ path: doc.path, reason: `in ${dir}, below the start folder; the Terminal UI reads rules from the repository root down to the folder a session starts in`, ...behaviour(TOOL, "root-down", "documented", DOC.grokProjectRules) });
    else if (!within(cwd, dir)) skipped.push({ path: doc.path, reason: `in ${dir}, which is not the start folder or above it`, ...behaviour(TOOL, "root-down", "documented", DOC.grokProjectRules) });
  }
  steps.push(...later);
  return { tool: TOOL, cwd, steps, skipped, warnings: [], notes };
}
