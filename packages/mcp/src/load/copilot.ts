// GitHub Copilot. One plan for three products: Copilot CLI, Copilot in VS Code and the cloud agent.
//
// What is tested and what isn't:
// - Copilot CLI 1.0.129 was run on 31 December 2026 (headless -p, macOS, a scripted model on localhost, so
//   every request could be read): 134 hand-written cases, each three times, and 1,000 random repos. Every
//   step this file makes follows those runs, and behaviours they covered are listed in CANARY_RUNS
//   (sources.ts), so the step says "canary" with that version.
// - VS Code and the cloud agent were not run. DOC.vscodeHarness says the three share a runtime, which is why
//   there is one plan. Where their docs say something else than the CLI did, the step carries `otherSurfaces`
//   with the docs' answer, and only there:
//   - a .github/instructions file with no applyTo: DOC.vscodeInstructionsRef says "There is no default
//     pattern" and describes only the Local harness (attach it by hand, or by its description); GitHub's
//     page doesn't say. The CLI sends the whole file at launch.
//   - a pattern with no slash: both vendors' tables say *.py matches in the root folder only. The CLI
//     matches the name at any depth.
//   - frontmatter that isn't valid YAML: the CLI reads applyTo and paths from it line by line. Nobody has
//     checked the others.
//
// What the CLI did (copilot-fields.ts has the frontmatter and pattern rules):
// - The top of the search is the Git root. With no Git repository only the start folder is read.
// - At launch, in every folder from the Git root down to the start folder: .github/copilot-instructions.md,
//   AGENTS.md, CLAUDE.md, .claude/CLAUDE.md and GEMINI.md, with the copilot-instructions.md files first.
//   CLAUDE.local.md is never read. Two of these are sent once only when their bytes are the same after
//   imports are expanded (a BOM aside).
// - At launch, from the Git root and the start folder and no folder between them:
//   .github/instructions/**/*.instructions.md and .claude/rules/**/*.md. A file with no pattern, or whose only
//   pattern is **, **/* or *, is sent whole. Any other gets one row in a table (pattern, path, description)
//   and its text is held back until the agent views a matching file.
// - After the model views an existing file: the held-back files whose pattern matches, and the five named
//   files, rules and instructions of every folder between that file and the Git root that wasn't read at
//   launch. Sibling folders count. Editing, creating, grep, glob, a shell cat and viewing a folder load nothing.
// - @path imports expand in AGENTS.md, CLAUDE.md, .claude/CLAUDE.md and copilot-instructions.md, relative
//   to the file: 8 files deep, 64 files and 524,288 bytes for one instruction file (a file that would go
//   past the bytes is left out and the ones after it still load).
// - Not modelled: skills and custom agents (their names and descriptions are sent at launch), ~/.copilot,
//   COPILOT_CUSTOM_INSTRUCTIONS_DIRS, folders the walk skips such as node_modules.
// - Not known: interactive mode, Linux, a real model's context limit, org and personal instructions.

import type { Doc } from "../doc.js";
import { dp } from "../escape.js";
import { approxTokens } from "../tokens.js";
import type { LoadContext } from "./context.js";
import { copilotScope, slashless } from "./copilot-fields.js";
import { chainTo, docTokens, expandImports, gitAbove, gitRootOf, join, within, type ImportHit } from "./files.js";
import { importSteps } from "./import-steps.js";
import { countCopilot } from "./match.js";
import { UNOPENED } from "./claude.js";
import { behaviour, DOC } from "./sources.js";
import type { OtherSurface as Elsewhere, LoadPlan, LoadStep, SkippedFile } from "./types.js";

const TOOL = "copilot";
const HOPS = 8;
const MAX_IMPORTS = 64;
const MAX_IMPORT_BYTES = 524_288;
/**
 * The start of the note on a file whose load time can't be told. No step says it since the runs of Copilot CLI
 * settled those files. why.ts still looks for it, and both go once the Codex and Gemini fixes that touch the
 * same lines are merged.
 */
export const COPILOT_UNSURE = "can't tell when it loads: ";
/** What Copilot's docs list, for a file that isn't on it. */
export const COPILOT_LIST = "AGENTS.md, CLAUDE.md, GEMINI.md, .github/copilot-instructions.md, .github/instructions and .claude/rules";
/** The products that were not run. */
const OTHERS = ["vscode", "cloud-agent"] as const;
const SRC = DOC.copilotCliInstructions;

/** The instruction files looked up by name in a folder, with the subfolder they may sit in. */
const FIRST: ReadonlyArray<readonly [string, string]> = [[".github", "copilot-instructions.md"]];
const NAMED: ReadonlyArray<readonly [string, string]> = [["", "AGENTS.md"], ["", "CLAUDE.md"], [".claude", "CLAUDE.md"], ["", "GEMINI.md"]];

/** The folder a named instruction file is for, or null when it isn't one or sits where Copilot doesn't look. */
function folderOf(rel: string): string | null {
  if (/(?:^|\/)\.claude\/rules\//.test(rel)) return null;
  const own = /^(?:(.*)\/)?\.claude\/CLAUDE\.md$/.exec(rel);
  if (own) return own[1] ?? "";
  const m = /^(?:(.*)\/)?(?:\.github\/copilot-instructions\.md|CLAUDE\.md|AGENTS\.md|GEMINI\.md)$/.exec(rel);
  const dir = m ? (m[1] ?? "") : null;
  return dir === ".claude" || dir?.endsWith("/.claude") ? null : dir;
}

/** The folder that holds the .github/instructions or .claude/rules a scoped file is in, or null. */
const holderOf = (rel: string): string | null => {
  const m = /^(?:(.*)\/)?(?:\.github\/instructions\/.*[^/]\.instructions\.md|\.claude\/rules\/.*\.md)$/.exec(rel);
  return m ? (m[1] ?? "") : null;
};

/** Imports past the limits of one instruction file, turned into lines that say so. */
function capped(hits: readonly ImportHit[]): ImportHit[] {
  const out: ImportHit[] = [];
  const left = new Set<string>();
  let files = 0;
  let bytes = 0;
  for (const h of hits) {
    if (h.via?.some((v) => left.has(v))) continue;
    if (h.tokens === 0 && !h.doc) {
      out.push(h);
      continue;
    }
    const size = h.doc ? h.doc.file.buf.length : h.tokens * 4;
    const why = files >= MAX_IMPORTS ? `past the ${MAX_IMPORTS} imported files Copilot CLI reads for one instruction file` : bytes + size > MAX_IMPORT_BYTES ? "would take this file's imports past 524,288 bytes, where Copilot CLI stops" : null;
    if (why) {
      left.add(h.path);
      out.push({ path: h.path, tokens: 0, note: `${why}, not counted`, ...(h.depth !== undefined ? { depth: h.depth } : {}), ...(h.via ? { via: h.via } : {}) });
      continue;
    }
    files++;
    bytes += size;
    out.push(h);
  }
  return out;
}

const bomless = (s: string): string => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
const cell = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, 1_000);

export async function planCopilot(ctx: LoadContext, cwd: string): Promise<LoadPlan> {
  const { files } = ctx;
  const steps: LoadStep[] = [];
  const skipped: SkippedFile[] = [];
  const warnings: string[] = [];
  const primary = ctx.docs.filter((d) => d.file.root === ctx.sandbox.primary);
  const git = await gitRootOf(files, cwd);
  // No .git in the project: the repository may start above the folder asitis was given, and then all of it is inside.
  const above = git === null && cwd !== "" ? gitAbove(ctx.sandbox.primary.real) : null;
  const top = git ?? (above === "above" ? "" : cwd);
  const chain = chainTo(cwd).filter((d) => within(d, top));
  const place = (dir: string): string => dir || "the project root";
  /** Why Copilot doesn't look in this folder, or null when it does. */
  const outside = (dir: string): string | null =>
    within(dir, top) ? null : git === null ? `outside ${place(cwd)}, the start folder: there is no Git repository here, and without one Copilot CLI reads the start folder and nothing above or beside it` : within(top, dir) ? `above ${place(top)}, the Git root where Copilot stops looking` : `outside ${place(top)}, the Git repository this session is in`;
  const off = behaviour(TOOL, git === null ? "no-git" : "above-root", "documented", SRC);

  const sent = new Map<string, Doc>();
  const push = async (doc: Doc, dir: string, launch: boolean): Promise<void> => {
    const rel = doc.file.rel;
    const b = behaviour(TOOL, launch ? "launch-chain" : "nested", "documented", SRC);
    const when = launch ? "at launch" : `when the agent views a file in ${dir}`;
    const name = rel.slice(rel.lastIndexOf("/") + 1);
    const hits = name === "GEMINI.md" ? [] : capped(await expandImports(ctx.sandbox, doc, new Set([doc.file.real]), 1, ctx.deadline, HOPS, "claude", undefined, true));
    // The same only when the bytes are, with the imports each one expands.
    const key = `${bomless(doc.text)}\0${hits.flatMap((h) => (h.doc ? [h.doc.file.real] : [])).join("\0")}`;
    const same = launch ? sent.get(key) : undefined;
    if (launch && !same) sent.set(key, doc);
    const twin = same && same.file.real !== doc.file.real ? same : null;
    const what = name === "copilot-instructions.md" ? (dir ? `repository instructions for ${dir}` : "repository instructions") : dir ? `${name} for ${dir}` : `root ${name}`;
    steps.push({ path: doc.path, kind: "file", trigger: launch ? "launch" : "on-read", when, tokens: docTokens(doc), scope: dir, counted: launch && !twin, ...b, note: twin ? `the same text as ${twin.path}, sent once` : what });
    if (twin) return;
    steps.push(...importSteps(hits, { trigger: launch ? "launch" : "on-read", when, scope: dir, counted: launch, ...behaviour(TOOL, "imports", "documented", DOC.copilotCliRef) }));
  };

  for (const names of [FIRST, NAMED]) for (const d of chain) for (const [sub, name] of names) {
    const at = sub ? join(d, sub) : d;
    const doc = await files.docIn(at, name);
    if (doc) {
      await push(doc, d, true);
      continue;
    }
    // A link asitis doesn't follow. Copilot CLI 1.0.129 left out one that leaves the repository, and loaded one
    // to a file inside it (claims symlink/outside-named and symlink/in-repo); a target that isn't markdown wasn't run.
    const rel = join(at, name);
    const to = await files.unopened(rel);
    if (to === null) continue;
    if (to.startsWith("a file outside")) skipped.push({ path: rel, reason: "a link to a file outside the project folder, and Copilot CLI doesn't load one that leaves the repository", ...behaviour(TOOL, "linked-outside", "documented", SRC) });
    else {
      steps.push({ path: rel, kind: "missing", trigger: "launch", when: "at launch", tokens: 0, scope: d, counted: false, ...behaviour(TOOL, "link-unopened", "assumed", SRC), note: `a link to ${to}. Copilot CLI follows a link to a file in the project, but ${UNOPENED}` });
      warnings.push(`${dp(rel)} is a link to ${to}. Copilot CLI follows a link to a file in the project, but ${UNOPENED}`);
    }
  }
  // Copilot CLI never reads it. Only VS Code's older Local harness has CLAUDE.local.md on its list.
  const local = await files.docIn(cwd, "CLAUDE.local.md");
  if (local) steps.push({ path: local.path, kind: "file", trigger: "setting", when: "only in VS Code's older Local harness, with chat.useClaudeMdFile on; the Copilot harness doesn't list it, and Copilot CLI 1.0.129 didn't read it", tokens: docTokens(local), scope: cwd, counted: false, ...behaviour(TOOL, "claude-local", "documented", DOC.vscodeInstructionsRef), note: "personal Claude instruction file" });

  // copilot-instructions.md below the root is no steering file to the walk, so it comes from the name list.
  const deep = ctx.launchOnly ? [] : (ctx.names ?? []).filter((n) => n.endsWith("/.github/copilot-instructions.md"));
  for (const rel of [...primary.map((d) => d.file.rel), ...deep]) {
    const dir = folderOf(rel);
    if (dir === null || chain.includes(dir)) continue;
    const reason = outside(dir);
    const doc = files.byRel.get(rel) ?? (reason ? null : await files.doc(rel));
    if (reason) skipped.push({ path: doc?.path ?? rel, reason, ...off });
    else if (doc) await push(doc, dir, false);
  }

  const rows: string[] = [];
  const atLaunch: { instructions: LoadStep[]; rules: LoadStep[] } = { instructions: [], rules: [] };
  const later: LoadStep[] = [];
  for (const d of primary) {
    const rel = d.file.rel;
    const h = holderOf(rel);
    if (h === null) {
      if (d.kind.kind === "copilot-scoped") skipped.push({ path: d.path, reason: "not in a .github/instructions folder, where Copilot looks for these (chat.instructionsFilesLocations can add folders in VS Code)", ...behaviour(TOOL, "instructions-location", "documented", SRC) });
      continue;
    }
    const rule = /(?:^|\/)\.claude\/rules\//.test(rel);
    const src = rule ? DOC.copilotCliRef : SRC;
    const reason = outside(h);
    if (reason) {
      skipped.push({ path: d.path, reason, ...off });
      continue;
    }
    const scope = copilotScope(d);
    if (scope.excluded) {
      skipped.push({ path: d.path, reason: "excludeAgent names cloud-agent or coding-agent, and Copilot CLI leaves the file out too (VS Code's docs don't mention excludeAgent)", ...behaviour(TOOL, "exclude-agent", "documented", src) });
      continue;
    }
    // The first look takes the Git root and the start folder. A folder between the two is never looked in.
    const first = h === top || h === cwd;
    if (!first && chain.includes(h)) {
      skipped.push({ path: d.path, reason: `in ${place(h)}, between the Git root and the start folder: Copilot CLI reads rules and instructions from those two and not from a folder between them`, ...behaviour(TOOL, "between", "documented", src) });
      continue;
    }
    const data = d.frontmatter.present && d.frontmatter.data ? d.frontmatter.data : {};
    const described = typeof data["description"] === "string" && data["description"].trim() !== "";
    const step = { path: d.path, kind: "file" as const, tokens: docTokens(d), scope: first ? top : h, counted: false };
    const kindOf = rule ? "Claude rule" : "instructions";
    const unread: Elsewhere | null = scope.lenient && !rule ? { surfaces: OTHERS, answer: "unknown", detail: `the frontmatter isn't valid YAML. Copilot CLI reads ${scope.key} from it anyway, and VS Code and the cloud agent weren't tested on it`, basis: "assumed", source: DOC.vscodeInstructionsRef } : null;
    if (scope.always) {
      const none = !scope.patterns.length;
      const how = none ? `no ${rule ? "paths" : "applyTo"}, so Copilot CLI sends the whole file` : `${scope.key} ${scope.patterns[0]} stands for every file, so Copilot CLI sends it at launch`;
      const docs: Elsewhere | null = rule || !none ? null : { surfaces: OTHERS, answer: "unknown", detail: `VS Code's reference says "There is no default pattern", ${described ? "and offers a file like this one by its description" : "so the file isn't applied by itself there"}; GitHub's page for the cloud agent doesn't say`, basis: "documented", source: DOC.vscodeInstructionsRef };
      const elsewhere = unread ?? docs;
      if (first) (rule ? atLaunch.rules : atLaunch.instructions).push({ ...step, trigger: "launch", when: "at launch", counted: true, ...behaviour(TOOL, rule ? "rule" : "no-applyTo", "documented", src), note: how, ...(elsewhere ? { surface: "cli" as const, otherSurfaces: [elsewhere] } : {}) });
      else later.push({ ...step, trigger: "on-read", when: `when the agent views a file in ${h}`, ...behaviour(TOOL, "rule-nested", "documented", src), note: `${kindOf} with ${none ? "no pattern" : `${scope.key} ${scope.patterns[0]}`}`, ...(elsewhere ? { surface: "cli" as const, otherSurfaces: [elsewhere] } : {}) });
      continue;
    }
    const patterns = scope.patterns;
    const shown = `${patterns.slice(0, 5).join(", ")}${patterns.length > 5 ? ", ..." : ""}`;
    // "No file matches" only when every file that could was listed: not with a node_modules the pattern points into.
    const open = (m: { count: number | null; complete: boolean }): number | null => (m.count === 0 && !m.complete ? null : m.count);
    const matches = open(countCopilot(ctx, patterns, top, first ? top : h));
    // Both vendors' tables put a pattern with no slash in the root folder only.
    const byDocs = !rule && patterns.some(slashless) ? open(countCopilot(ctx, patterns, top, first ? top : h, true)) : matches;
    const docs: Elsewhere | null = matches !== null && byDocs !== null && byDocs !== matches ? { surfaces: OTHERS, answer: byDocs === 0 ? "not-now" : "later", detail: "GitHub's and VS Code's pattern tables put a pattern without a slash in the root folder only", basis: "documented", source: DOC.githubRepoInstructions, matches: byDocs } : null;
    const elsewhere = unread ?? docs;
    later.push({ ...step, trigger: "on-match", when: `when the agent views a file ${first ? "" : `in ${h} `}matching ${shown}`, patterns, matches, ...behaviour(TOOL, "applyTo", "documented", src), note: `${kindOf} with ${scope.key}`, ...(elsewhere ? { surface: "cli" as const, otherSurfaces: [elsewhere] } : {}) });
    if (first) rows.push(`| ${cell(patterns.join(", "))} | '${rel}' | ${described ? cell(String(data["description"])) : ""} |`);
  }
  steps.push(...atLaunch.instructions, ...atLaunch.rules);
  if (rows.length) {
    const table = `| Pattern | File Path | Description |\n| ------- | --------- | ----------- |\n${rows.join("\n")}\n`;
    steps.push({ path: `Table of path-scoped instruction files (${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "file" : "files"})`, kind: "listing", trigger: "launch", when: "at launch", tokens: approxTokens(table), scope: top, counted: true, ...behaviour(TOOL, "table", "documented", SRC), note: "one row for each file with a pattern: the pattern, the path and the description. Copilot CLI writes the full path; this counts the path inside the project" });
  }
  steps.push(...later);
  const notes = [
    "VS Code and the cloud agent: the Copilot steps are what Copilot CLI 1.0.129 did on 31 December 2026 (headless, macOS, a scripted model). The other two share its runtime by their docs but were not run, so a step has a second line where their docs say something else.",
    "What loads a later file in Copilot CLI 1.0.129 is the agent opening a file with its view tool. An edit, a new file, a search, a shell command such as cat and opening a folder load nothing.",
    "Copilot's home folder (~/.copilot), the names and descriptions of skills and custom agents that Copilot CLI also sends at launch, chat.instructionsFilesLocations, COPILOT_CUSTOM_INSTRUCTIONS_DIRS, and personal and organization instructions are not visible here. The Local harness is deprecated (removed in February 2027) and has its own settings.",
  ];
  if (git === null && cwd !== "") notes.push(above === "above" ? "The Git repository starts above the folder asitis was given, so instruction files further up aren't counted." : "No .git folder at or above the start folder. Copilot CLI 1.0.129 then reads the start folder only, so nothing above it is counted.");
  return { tool: TOOL, cwd, steps, skipped, warnings, notes };
}
