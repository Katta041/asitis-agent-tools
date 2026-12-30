// GitHub Copilot: the Copilot harness, which is what VS Code starts with and what Copilot CLI and the GitHub
// Copilot app run, for a session started in one folder.
//
// Sources, read 28 December 2026:
// - DOC.vscodeHarness: "A shared runtime across Copilot products: core capabilities and behavior are more
//   consistent across VS Code, GitHub Copilot CLI, and the GitHub Copilot app". The Local harness is
//   deprecated and goes in February 2027.
// - DOC.vscodeInstructionsRef has a table with only .github/copilot-instructions.md, AGENTS.md and
//   .github/instructions for Copilot, then says "Some harnesses support additional native formats. See the
//   Copilot instruction locations", which are the two GitHub pages below. No page says in so many words that a
//   VS Code session reads CLAUDE.md, GEMINI.md or .claude/rules; that follows from the shared runtime, so
//   those are marked assumed. DOC.copilotCliRef documents them for the CLI.
// - DOC.copilotCliRef, "Custom instructions locations": CLAUDE.md, GEMINI.md, AGENTS.md,
//   .github/instructions/**/*.instructions.md, .claude/rules/**/*.md and .github/copilot-instructions.md, "all
//   are merged". A rule is read "the same way" as an instructions file and is scoped with paths or applyTo;
//   @path imports work in AGENTS.md, CLAUDE.md and copilot-instructions.md.
// - DOC.copilotCliInstructions: those files are found in "the repository root, the current working directory,
//   intermediate directories between them, and any directories nested in the path of a file it is working
//   on". For .github/instructions the first look is the root and the working directory only, and then the
//   folders along a file's path. Identical copies are sent once. A file with excludeAgent: "cloud-agent" is
//   ignored. The CLI's changelog names .claude/CLAUDE.md "at the repository root and in the working directory".
// - Patterns: both vendors' tables say *.py matches in the root folder only, and **/*.py at any depth.
// - An .instructions.md file with no applyTo: DOC.vscodeInstructionsRef says "There is no default pattern" and
//   describes only the Local harness (attach it by hand), and GitHub's page doesn't say. So it's listed, not counted.
//   A .claude/rules file with no paths is taken to load at the start. The reference says a rule is read "the
//   same way" as an instructions file, and VS Code's "applies generally" is about the Claude harness.
// - The depth limit for imports isn't given; this follows five hops.

import type { Doc } from "../doc.js";
import type { LoadContext } from "./context.js";
import { chainTo, docTokens, expandImports, gitRootOf, join, within } from "./files.js";
import { patternList } from "./glob.js";
import { importSteps } from "./import-steps.js";
import { countMatches } from "./match.js";
import { behaviour, DOC } from "./sources.js";
import type { LoadPlan, LoadStep, SkippedFile } from "./types.js";

const TOOL = "copilot";
const HOPS = 5;
/** The start of the note on a file whose load time can't be told; asitis why answers "Can't tell" with it. */
export const COPILOT_UNSURE = "can't tell when it loads: ";
/** What Copilot's docs list, for a file that isn't on it. */
export const COPILOT_LIST = "AGENTS.md, CLAUDE.md, GEMINI.md, .github/copilot-instructions.md, .github/instructions and .claude/rules";

/** The instruction files looked up by name in a folder, with the subfolder they may sit in. */
const NAMED: ReadonlyArray<readonly [string, string]> = [[".github", "copilot-instructions.md"], ["", "AGENTS.md"], ["", "CLAUDE.md"], [".claude", "CLAUDE.md"], ["", "GEMINI.md"]];

/** The folder a named instruction file is for, or null when it isn't one or sits where Copilot doesn't look. */
function folderOf(rel: string): string | null {
  if (/(?:^|\/)\.claude\/rules\//.test(rel)) return null;
  const m = /^(?:(.*)\/)?(?:\.github\/copilot-instructions\.md|(?:\.claude\/)?CLAUDE\.md|AGENTS\.md|GEMINI\.md)$/.exec(rel);
  const dir = m ? (m[1] ?? "") : null;
  return dir === ".claude" || dir?.endsWith("/.claude") ? null : dir;
}

/** The folder that holds the .github/instructions or .claude/rules a scoped file is in, or null. */
const holderOf = (rel: string): string | null => {
  const m = /^(?:(.*)\/)?(?:\.github\/instructions\/.*[^/]\.instructions\.md|\.claude\/rules\/.*\.md)$/.exec(rel);
  return m ? (m[1] ?? "") : null;
};

const broken = (d: Doc): boolean => d.frontmatter.problems.some((p) => p.rule === "frontmatter-yaml" || p.rule === "frontmatter-not-mapping" || p.rule === "frontmatter-too-large");

export async function planCopilot(ctx: LoadContext, cwd: string): Promise<LoadPlan> {
  const { files } = ctx;
  const steps: LoadStep[] = [];
  const skipped: SkippedFile[] = [];
  const primary = ctx.docs.filter((d) => d.file.root === ctx.sandbox.primary);
  const git = await gitRootOf(files, cwd);
  const top = git ?? "";
  const chain = chainTo(cwd).filter((d) => within(d, top));
  const place = (dir: string): string => dir || "the project root";
  /** Why Copilot doesn't look in this folder, or null when it does. */
  const outside = (dir: string): string | null => (chain.includes(dir) || within(dir, cwd) ? null : within(cwd, dir) ? `above ${top}, the Git root where Copilot stops looking` : `in ${place(dir)}, which is not the start folder, above it or below it`);

  const sent = new Map<string, Doc>();
  const push = async (doc: Doc, dir: string, launch: boolean): Promise<void> => {
    const rel = doc.file.rel;
    // The changelog names .claude/CLAUDE.md for the root and the start folder only.
    const sure = !/(?:CLAUDE|GEMINI)\.md$/.test(rel) && !(rel.endsWith(".claude/CLAUDE.md") && dir !== top && dir !== cwd) && (git !== null || dir === cwd || !launch);
    const b = behaviour(TOOL, launch ? "launch-chain" : "nested", sure ? "documented" : "assumed", DOC.copilotCliInstructions);
    const when = launch ? "at launch" : `when the agent works with a file in ${dir}`;
    const text = doc.text.trim();
    const same = launch ? sent.get(text) : undefined;
    if (launch && !same) sent.set(text, doc);
    const twin = same && same.file.real !== doc.file.real ? same : null;
    const name = rel.slice(rel.lastIndexOf("/") + 1);
    const what = name === "copilot-instructions.md" ? (dir ? `repository instructions for ${dir}` : "repository instructions") : dir ? `${name} for ${dir}` : `root ${name}`;
    steps.push({ path: doc.path, kind: "file", trigger: launch ? "launch" : "on-read", when, tokens: docTokens(doc), scope: dir, counted: launch && !twin, ...b, note: twin ? `the same text as ${twin.path}, sent once` : what });
    if (twin || name === "GEMINI.md") return;
    const hits = await expandImports(ctx.sandbox, doc, new Set([doc.file.real]), 1, ctx.deadline, HOPS, "claude", undefined, true);
    steps.push(...importSteps(hits, { trigger: launch ? "launch" : "on-read", when, scope: dir, counted: launch, ...behaviour(TOOL, "imports", b.basis, DOC.copilotCliRef) }));
  };

  for (const d of chain) for (const [sub, name] of NAMED) {
    const doc = await files.docIn(sub ? join(d, sub) : d, name);
    if (doc) await push(doc, d, true);
  }
  // Only the older Local harness has CLAUDE.local.md on its list.
  const local = await files.docIn(cwd, "CLAUDE.local.md");
  if (local) steps.push({ path: local.path, kind: "file", trigger: "setting", when: "only in VS Code's older Local harness, with chat.useClaudeMdFile on; the Copilot harness doesn't list it", tokens: docTokens(local), scope: cwd, counted: false, ...behaviour(TOOL, "claude-local", "documented", DOC.vscodeInstructionsRef), note: "personal Claude instruction file" });

  // copilot-instructions.md below the root is no steering file to the walk, so it comes from the name list.
  const deep = ctx.launchOnly ? [] : (ctx.names ?? []).filter((n) => n.endsWith("/.github/copilot-instructions.md"));
  for (const rel of [...primary.map((d) => d.file.rel), ...deep]) {
    const dir = folderOf(rel);
    if (dir === null || chain.includes(dir)) continue;
    const reason = outside(dir);
    const doc = files.byRel.get(rel) ?? (reason ? null : await files.doc(rel));
    if (reason) skipped.push({ path: doc?.path ?? rel, reason, ...behaviour(TOOL, "launch-chain", "documented", DOC.copilotCliInstructions) });
    else if (doc) await push(doc, dir, false);
  }

  for (const d of primary) {
    const rel = d.file.rel;
    const h = holderOf(rel);
    if (h === null) {
      if (d.kind.kind === "copilot-scoped") skipped.push({ path: d.path, reason: "not in a .github/instructions folder, where Copilot looks for these (chat.instructionsFilesLocations can add folders in VS Code)", ...behaviour(TOOL, "instructions-location", "documented", DOC.copilotCliInstructions) });
      continue;
    }
    const rule = /(?:^|\/)\.claude\/rules\//.test(rel);
    const src = rule ? DOC.copilotCliRef : DOC.copilotCliInstructions;
    const reason = outside(h);
    if (reason) {
      skipped.push({ path: d.path, reason, ...behaviour(TOOL, "instructions-location", "documented", src) });
      continue;
    }
    const data = d.frontmatter.present && d.frontmatter.data ? d.frontmatter.data : {};
    if (!rule && patternList(data["excludeAgent"]).includes("cloud-agent")) {
      skipped.push({ path: d.path, reason: "excludeAgent names cloud-agent, and Copilot CLI skips those files too", ...behaviour(TOOL, "exclude-agent", "documented", src) });
      continue;
    }
    // First look: the Git root and the start folder. Other folders come in with a file on their path.
    const first = h === top || h === cwd;
    const step = { path: d.path, kind: "file" as const, tokens: docTokens(d), scope: chain.includes(h) ? "" : h };
    const basis = rule ? "assumed" as const : "documented" as const;
    const patterns = patternList(data["paths"]).length && rule ? patternList(data["paths"]) : patternList(data["applyTo"]);
    if (broken(d) || (!rule && !patterns.length)) {
      const why = broken(d) ? "its frontmatter doesn't parse" : `it has no applyTo, and Copilot's docs don't say what happens then (the older Local harness ${typeof data["description"] === "string" && data["description"].trim() ? "goes by its description" : "waits for you to attach it"})`;
      steps.push({ ...step, trigger: "launch", when: "at launch", counted: false, ...behaviour(TOOL, "no-applyTo", "assumed", src), note: `${COPILOT_UNSURE}${why}` });
    } else if (patterns.length) {
      steps.push({ ...step, trigger: "on-match", when: `when the agent works with a file matching ${patterns.slice(0, 5).join(", ")}${patterns.length > 5 ? ", ..." : ""}`, patterns, matches: matching(ctx, patterns, chain.includes(h) ? [top, cwd, h] : [h], chain.includes(h) ? null : top), counted: false, ...behaviour(TOOL, "applyTo", basis, src), note: rule ? "Claude rule with paths" : "instructions with applyTo" });
    } else if (first) steps.push({ ...step, trigger: "launch", when: "at launch", counted: true, ...behaviour(TOOL, "rule", basis, src), note: "Claude rule" });
    else steps.push({ ...step, scope: h, trigger: "on-read", when: `when the agent works with a file in ${h}`, counted: false, ...behaviour(TOOL, "rule-nested", basis, src), note: "Claude rule" });
  }
  const notes = ["This is the Copilot harness, which VS Code starts with and Copilot CLI runs. VS Code's own table lists only .github/copilot-instructions.md, AGENTS.md and .github/instructions for it and points to Copilot CLI's docs for the rest, so CLAUDE.md, GEMINI.md and .claude/rules are marked assumed. The Local harness is deprecated (removed in February 2027) and has its own settings. chat.instructionsFilesLocations, COPILOT_CUSTOM_INSTRUCTIONS_DIRS, personal instructions and organization instructions are not visible here."];
  if (git === null && cwd !== "") notes.push("No .git folder at or above the start folder inside the project, so this assumes the project folder is the repository root.");
  return { tool: TOOL, cwd, steps, skipped, warnings: [], notes };
}

/** Files that match now. For a folder below the start folder, null when the docs leave open what a pattern counts from. */
function matching(ctx: LoadContext, patterns: string[], bases: string[], alsoFrom: string | null): number | null {
  const m = countMatches(ctx, patterns, bases, "root").count;
  if (alsoFrom === null || m !== 0) return m;
  return countMatches(ctx, patterns, alsoFrom, "root").count === 0 ? 0 : null;
}
