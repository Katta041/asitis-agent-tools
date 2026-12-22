// Kiro (IDE and CLI): workspace steering files and AGENTS.md, for the folder opened as the
// workspace (the start folder).
//
// Kiro steering docs (DOC.kiroSteering, page dated 21 October 2026, read 2 December 2026; rechecked
// 22 December 2026, page now dated 21 December 2026, the points below unchanged):
// - workspace steering is .kiro/steering/ in the project root; global steering is ~/.kiro/steering/;
// - inclusion in frontmatter is always (the default), fileMatch with fileMatchPattern (one glob or a
//   list), manual (#name in chat or the / menu) or auto (picked from name and description);
// - AGENTS.md has no inclusion modes and is always included, from the workspace root and from
//   subfolders. The docs do not say whether a subfolder's file loads at launch or when Kiro works
//   there, so those are listed but not counted;
// - #[[file:path]] pulls a workspace file into the steering text;
// - Kiro CLI V3 supports all four modes; V1 and V2 load only always files by themselves;
// - a custom agent loads steering only when its resources list it.
// Nothing here has been checked with a canary run yet.

import { approxTokens } from "../tokens.js";
import type { LoadContext } from "./context.js";
import { dirOf, within } from "./files.js";
import { kiroFileRefs, kiroPatterns, kiroWorkspace } from "./kiro-refs.js";
import { countMatches } from "./match.js";
import { behaviour, DOC } from "./sources.js";
import type { LoadPlan, LoadStep, SkippedFile } from "./types.js";

const TOOL = "kiro";

export async function planKiro(ctx: LoadContext, cwd: string): Promise<LoadPlan> {
  const steps: LoadStep[] = [];
  const later: LoadStep[] = [];
  const skipped: SkippedFile[] = [];
  const primary = ctx.docs.filter((d) => d.file.root === ctx.sandbox.primary);
  let refs = 0;

  for (const d of primary) {
    if (d.kind.kind !== "kiro-steering") continue;
    const scope = kiroWorkspace(d.file.rel) ?? dirOf(d.file.rel);
    if (scope !== cwd) {
      skipped.push({ path: d.path, reason: `steering for ${scope || "the project root"}; Kiro reads .kiro/steering/ from the folder it opens as the workspace`, ...behaviour(TOOL, "workspace-steering", "documented", DOC.kiroSteering) });
      continue;
    }
    const tokens = approxTokens(d.text);
    const data = d.frontmatter.present ? d.frontmatter.data : null;
    const mode = data ? data["inclusion"] : undefined;
    if (d.frontmatter.problems.some((p) => p.rule === "frontmatter-yaml" || p.rule === "frontmatter-unclosed" || p.rule === "frontmatter-too-large")) {
      steps.push({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope, counted: false, ...behaviour(TOOL, "unreadable-frontmatter", "assumed", DOC.kiroSteering), note: "the frontmatter does not parse, so the inclusion mode is unknown and the file is not in the total" });
      continue;
    }
    const name = d.file.rel.slice(d.file.rel.lastIndexOf("/") + 1).replace(/\.md$/i, "");
    if (mode === "fileMatch") {
      const globs = kiroPatterns(data!["fileMatchPattern"]);
      if (!globs.length) {
        skipped.push({ path: d.path, reason: "inclusion is fileMatch with no fileMatchPattern, so there is nothing to match", ...behaviour(TOOL, "file-match", "documented", DOC.kiroSteering) });
        continue;
      }
      const m = countMatches(ctx, globs, [scope, ""]);
      later.push({ path: d.path, kind: "file", trigger: "on-match", when: `when Kiro works with a file matching ${globs.slice(0, 5).join(", ")}${globs.length > 5 ? ", ..." : ""}`, patterns: globs, matches: m.count, tokens, scope, counted: false, ...behaviour(TOOL, "file-match", "documented", DOC.kiroSteering), note: "inclusion: fileMatch" });
    } else if (mode === "manual") {
      later.push({ path: d.path, kind: "file", trigger: "on-invoke", when: `only when you type #${name} or pick it from the / menu`, tokens, scope, counted: false, ...behaviour(TOOL, "manual", "documented", DOC.kiroSteering), note: "inclusion: manual" });
    } else if (mode === "auto") {
      later.push({ path: d.path, kind: "file", trigger: "on-invoke", when: "when Kiro decides it is relevant from its description, or when you pick it from the / menu", tokens, scope, counted: false, ...behaviour(TOOL, "auto", "documented", DOC.kiroSteering), note: "inclusion: auto" });
    } else if (mode === undefined || mode === "always") {
      refs += kiroFileRefs(d).length;
      steps.push({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope, counted: true, ...behaviour(TOOL, "always", "documented", DOC.kiroSteering), note: mode === undefined ? "always included (no inclusion set)" : "inclusion: always" });
    } else {
      // An inclusion value the docs do not list. Shown, but not counted: we do not know what Kiro does with it.
      steps.push({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope, counted: false, ...behaviour(TOOL, "unknown-inclusion", "assumed", DOC.kiroSteering), note: "inclusion is not always, fileMatch, manual or auto; the docs do not say what Kiro does with it, so it is not in the total" });
    }
  }

  for (const d of primary) {
    if (!d.file.rel.endsWith("AGENTS.md") || d.kind.kind !== "agents-md") continue;
    const dir = dirOf(d.file.rel);
    const tokens = approxTokens(d.text);
    if (dir === cwd) {
      refs += kiroFileRefs(d).length;
      steps.push({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope: dir, counted: true, ...behaviour(TOOL, "agents-root", "documented", DOC.kiroSteering), note: "AGENTS.md, always included" });
    } else if (within(dir, cwd)) {
      steps.push({ path: d.path, kind: "file", trigger: "launch", when: "at launch", tokens, scope: dir, counted: false, ...behaviour(TOOL, "agents-nested", "assumed", DOC.kiroSteering), note: "AGENTS.md in a subfolder; the docs say Kiro finds and loads it, not whether that is at launch, so it is not in the total" });
    } else {
      skipped.push({ path: d.path, reason: `in ${dir || "the project root"}, outside the opened folder`, ...behaviour(TOOL, "outside-workspace", "assumed", DOC.kiroSteering) });
    }
  }
  steps.push(...later);

  const notes = ["Global steering in ~/.kiro/steering/ is not visible here. The opened folder is taken as the Kiro workspace. Kiro CLI V1 and V2 load only the always files by themselves, and a custom agent loads steering only when its resources list it."];
  if (refs) notes.push(`${refs.toLocaleString("en-US")} #[[file:]] or #[[folder:]] ${refs === 1 ? "reference" : "references"} in Kiro files that load at launch: Kiro adds the referenced content to the steering text, and that is not in the estimate.`);
  return { tool: TOOL, cwd, steps, skipped, warnings: [], notes };
}
