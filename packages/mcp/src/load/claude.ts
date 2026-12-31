// Claude Code: what loads when a session starts in a folder, and what loads later.
//
// Claude Code memory docs (DOC.claudeMemoryLoad, read 15 November 2026; rechecked 22 December 2026,
// still matching, with two additions noted below):
// - CLAUDE.md and CLAUDE.local.md in the working folder and every folder above it load at launch,
//   root first; within a folder CLAUDE.local.md comes after CLAUDE.md. .claude/CLAUDE.md counts as a
//   project CLAUDE.md. We cannot see above the --root folder.
// - CLAUDE.md files in subfolders load once Claude reads, writes or edits a file in that subfolder.
// - @imports expand up to four hops, relative to the importing file. Block HTML comments are stripped.
// - .claude/rules/**/*.md without paths load at launch; with paths they load when Claude reads a
//   matching file, patterns relative to the folder that holds .claude. Rules in nested .claude/rules
//   folders load on demand.
// - From v2.1.309 a file that loads on demand (subfolder CLAUDE.md and its imports, nested rules,
//   path-scoped rules) is cut at 40,000 characters on a 200K window (DOC.claudeOnDemandCut). Our
//   canary on 2.1.312 did not see that cut, so we warn instead of cutting.
// - An @import whose file resolves outside the start folder is external (DOC.claudeImports). The
//   first time a project has one, an interactive session asks the user to approve external imports;
//   the answer is stored per project and the dialog does not come back. Until approved they do not
//   load, and claude -p never shows the dialog, so there they load only if approved earlier. This is
//   what makes an ancestor CLAUDE.md's @AGENTS.md look unexpanded in a -p run (claude-code issue
//   78697). Canary on 2.1.312 and 2.1.325 (2026-11-15), interactive and -p, both answers.
// - A file over 4 MiB is skipped (DOC.claudeTooLarge).
// - AGENTS.md (DOC.claudeAgentsMd): read only when no CLAUDE.md, .claude/CLAUDE.md or CLAUDE.local.md
//   sits in the working folder or above; then every AGENTS.md and .claude/AGENTS.md from there up
//   loads at launch, and a subfolder's AGENTS.md when Claude reads a file there and that subfolder
//   has none of the three CLAUDE.md files. AGENTS.override.md, AGENTS.local.md and .agents/ are never read.
//   22 December 2026: the docs now say a subfolder AGENTS.md loads when Claude "opens a file there
//   with the Read tool" (a subfolder CLAUDE.md also loads on write or edit), and that AGENTS.md is
//   not read before v2.1.277, with the built-in plugin off, or under the claude-md project
//   instructions setting.
// Skills docs (DOC.claudeSkills): .claude/skills in the working folder and every parent load at
// launch (names and descriptions in the listing); nested ones the first time Claude reads or edits a
// file in that folder.

//
// Seen on 2.1.357 (macOS, claude -p, project settings only, 28 December 2026), beyond the docs:
// - a CLAUDE.md with nothing in it, or only frontmatter or HTML comments, does not switch off the
//   AGENTS.md fallback;
// - a subfolder's AGENTS.md is switched off by a CLAUDE.md in the start folder, above it, or in that
//   subfolder, and not by one in a folder in between;
// - the @imports of a rule with paths load with the folder's other rules, not when the rule matches; a rule
//   whose only pattern is **, or whose paths is a number or a map, loads at launch;
// - a CLAUDE.md or AGENTS.md inside .claude/rules is a rule, and a CLAUDE.md there that loads at launch also
//   switches AGENTS.md off; a rule file ending in .MD does not load;
// - CLAUDE.md and AGENTS.md in .github or .cursor load when Claude reads a file in there;
// - skills, commands and subagents above the Git root are not listed, though a CLAUDE.md there loads;
// - a rule that's a link to a file outside the start folder does not load, by its own link or its folder's. A
//   CLAUDE.md, AGENTS.md, skill, command or subagent reached the same way does.

import path from "node:path";
import type { Doc } from "../doc.js";
import { dp } from "../escape.js";
import { inMemoryFolder } from "../kinds.js";
import { memoryIndexLoad } from "../memory-index.js";
import { VENDOR } from "../limits.js";
import { approxTokens } from "../tokens.js";
import type { LoadContext } from "./context.js";
import {
  agentListingTokens,
  bodyTokens,
  bringsIn,
  chainTo,
  claudeOf,
  claudeFilesIn,
  dirOf,
  expandImports,
  hangsOn,
  join,
  missingImportWarnings,
  scopeOf,
  skillListingTokens,
  claudeFilesAt,
  countingRules,
  gitRootOf,
  namedInRules,
  nothingToLoad,
  nothingWords,
  pluginOf,
  rulePatterns,
  stripBlockComments,
  within,
  type ImportHit, docTokens } from "./files.js";
import { claudePaths, deadWords } from "./claude-paths.js";
import { countClaude } from "./match.js";
import { ifImported, unreadBy, unreadNames } from "./unread.js";
import { behaviour, DOC } from "./sources.js";
import type { Cut, ItemPlace, LoadPlan, LoadStep, SkippedFile, Trigger, UnreadImport } from "./types.js";

const TOOL = "claude-code";
const fmt = (x: number): string => x.toLocaleString("en-US");
const MEMORY_LIMIT = `${VENDOR.memoryIndexLines} lines or ${fmt(VENDOR.memoryIndexChars)} characters`;
const where = (dir: string): string => dir || "the project root";

/** Where a skill, command or subagent file sits: the folder that holds its .claude, and what it is. */
function claudeItem(rel: string): { holder: string; what: "skill" | "command" | "agent" } | null {
  let m = /^(?:(.*)\/)?\.claude\/skills\/[^/]+\/SKILL\.md$/.exec(rel);
  if (m) return { holder: m[1] ?? "", what: "skill" };
  m = /^(?:(.*)\/)?\.claude\/(commands|agents)\/.+\.md$/i.exec(rel);
  if (m) return { holder: m[1] ?? "", what: m[2]!.toLowerCase() === "agents" ? "agent" : "command" };
  return null;
}

/** Whether Claude Code loads this skill, command or subagent in a session started at the primary root. */
export function claudeCodeLoads(d: Doc): "yes" | "nested" | "no" {
  const it = claudeItem(d.file.rel);
  if (!it) return "no";
  return it.holder === "" ? "yes" : "nested";
}

/**
 * The documented on-demand limit (40,000 characters on a 200K window, from 2.1.309). Canary runs on
 * 2.1.312 (Haiku and Sonnet, 2026-11-14) still saw the end of a 50,000-character subfolder CLAUDE.md,
 * so this is a warning about a documented limit, not a cut we claim happens.
 */
function onDemandLimit(text: string, shown: string): string | null {
  if (text.length <= VENDOR.claudeOnDemandChars) return null;
  return `${shown} is ${fmt(text.length)} characters and loads on demand; Claude Code's docs say such files are cut at ${fmt(VENDOR.claudeOnDemandChars)} characters on a 200K context window (2.1.309 and later), though a canary on 2.1.312 still saw the end. Keep it under ${fmt(VENDOR.claudeOnDemandChars)} characters, or split it into rules`;
}

/** A plugin keeps its skills in a folder of its own, and Claude Code loads them for people who install it. */
export const pluginWords = (manifest: string): string => `it belongs to the plugin in ${dp(manifest)}, so Claude Code loads it for people who install the plugin and not from here`;
export const UNOPENED = "asitis doesn't open it, so it isn't counted";
export const LINKED_OUTSIDE = "outside the start folder, and Claude Code skips a rule that's a link to a file there";
const linkedOutside = (real: string): string => `it's really ${dp(real)}, ${LINKED_OUTSIDE}`;
export const RULE_ENDING = "Claude Code only takes files ending in .md, in lower case, from .claude/rules";

export async function planClaude(ctx: LoadContext, cwd: string): Promise<LoadPlan> {
  const { sandbox, files, deadline } = ctx;
  const steps: LoadStep[] = [];
  const skipped: SkippedFile[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const shadowedBy = new Map<string, string>();
  const chain = chainTo(cwd);
  const atRoot = cwd === "";
  const launchWhen = "at launch";
  const readWhen = (dir: string): string => `when Claude reads or edits a file in ${dir}`;
  const primary = ctx.docs.filter((d) => d.file.root === sandbox.primary);

  // Imports whose file sits outside the start folder, and imports reached through one, wait for the
  // external-imports approval. From the project root nothing in the project is outside.
  const external: string[] = [];
  /** Files that load through an import and that asitis doesn't open: what they import in turn is unknown. */
  const unread: UnreadImport[] = [];
  const refused = new Map<string, { by: string; ending: string }>();
  /** Entries and warnings that say nothing imports an AGENTS.md, for when one of those could. */
  const shadowed: Array<{ entry: SkippedFile; warning?: number }> = [];
  /** Warnings that an AGENTS.md is ignored, and the files a rule brings in at launch: one of those isn't ignored. */
  const ignored: Array<{ real: string; warning: number }> = [];
  const byRule = new Set<string>();
  const approvalNote = "outside the start folder: Claude Code asks you to approve external imports the first time, once per project. Until you say yes it does not load, and if you say no it stays off. claude -p never asks, so there it loads only if you approved it in an interactive session before";
  const pushImports = (hits: ImportHit[], trigger: Trigger, when: string, scope: string, counted: boolean, onDemand: boolean): void => {
    const b = behaviour(TOOL, "imports", "documented", DOC.claudeImports);
    const gated: boolean[] = [];
    for (const h of hits) {
      const kind: LoadStep["kind"] = h.overflow ? "overflow" : h.missingFrom || h.tokens === 0 && /not counted/.test(h.note ?? "") ? "missing" : "import";
      const depth = h.depth ?? 1;
      const outside = h.rel !== undefined && !within(h.rel, cwd);
      const wait = (depth > 1 && gated[depth - 1] === true) || outside;
      gated[depth] = wait;
      if (outside && kind === "import") external.push(h.path);
      const by = h.via?.at(-1)?.replace(/ \(symlink to [^\n]*\)$/, "") ?? "";
      if (h.refused && !refused.has(h.refused.real)) refused.set(h.refused.real, { by, ending: h.refused.ending });
      if (kind === "import" && h.unread && depth < VENDOR.importMaxHops) unread.push({ rel: h.path, by, ...(wait ? { waits: true as const } : {}) });
      const tokens = h.tokens;
      if (onDemand && h.doc && !wait) {
        const w = onDemandLimit(stripBlockComments(h.doc), h.path);
        if (w) warnings.push(w);
      }
      const ext = wait && kind === "import";
      steps.push({
        path: h.path,
        kind,
        trigger: ext ? "on-approval" : trigger,
        when: ext ? (trigger === "launch" ? "after you approve external imports for this project" : `${when}, after you approve external imports for this project`) : when,
        ...(h.via ? { via: h.via } : {}),
        ...(h.depth !== undefined ? { depth: h.depth } : {}),
        tokens,
        scope,
        counted: ext ? false : counted,
        ...(ext ? behaviour(TOOL, "external-imports-approval", "documented", DOC.claudeImports) : b),
        ...(ext ? { note: outside ? approvalNote : `imported through a file outside the start folder, so it waits for the same approval` } : h.note ? { note: h.note } : {}),
        ...(h.missingFrom ? { missingFrom: h.missingFrom } : {}),
      });
    }
  };

  // 1. Instruction files from the root down to the start folder.
  const counting: string[] = [];
  for (const d of chain) {
    const loads = await claudeFilesIn(files, d);
    counting.push(...loads);
    for (const rel of await claudeFilesAt(files, d)) {
      const blank = loads.includes(rel) ? null : await files.doc(rel);
      if (blank) skipped.push({ path: blank.path, reason: nothingWords(blank), ...behaviour(TOOL, "nothing-to-load", "documented", DOC.claudeMemoryLoad) });
    }
  }
  const switches = [...counting, ...countingRules(ctx.docs, cwd)];
  const usingClaude = switches.length > 0;
  const instr: Array<{ rel: string; dir: string }> = [];
  if (usingClaude) {
    for (const rel of counting) instr.push({ rel, dir: scopeOf(rel) });
  } else {
    for (const d of chain) {
      for (const name of ["AGENTS.md", ".claude/AGENTS.md"]) if (await files.hasFile(name.includes("/") ? join(d, ".claude") : d, "AGENTS.md") || (await files.unopened(join(d, name))) !== null) instr.push({ rel: join(d, name), dir: d });
    }
  }
  for (const it of instr) {
    const d = await files.doc(it.rel);
    if (!d) {
      // A link to .rules, or out of the root: Claude Code loads it whatever it's called (2.1.357), and asitis doesn't open it.
      const to = await files.unopened(it.rel);
      if (to !== null) {
        const why = `a link to ${to}. Claude Code loads it, but ${UNOPENED}`;
        steps.push({ path: it.rel, kind: "missing", trigger: "launch", when: launchWhen, tokens: 0, scope: it.dir, counted: false, basis: "documented", source: DOC.claudeMemoryLoad, note: why });
        warnings.push(`${dp(it.rel)} is ${why}`);
        continue;
      }
      skipped.push({ path: it.rel, reason: "could not be read", basis: "documented", source: DOC.claudeMemoryLoad });
      continue;
    }
    if (d.file.buf.length > VENDOR.claudeMaxFileBytes) {
      skipped.push({ path: d.path, reason: `over 4 MiB (${fmt(d.file.buf.length)} bytes); Claude Code skips files this large`, basis: "documented", source: DOC.claudeTooLarge });
      seen.add(d.file.real);
      continue;
    }
    if (seen.has(d.file.real)) continue;
    seen.add(d.file.real);
    if (nothingToLoad(d)) {
      skipped.push({ path: d.path, reason: nothingWords(d), ...behaviour(TOOL, "nothing-to-load", "documented", DOC.claudeMemoryLoad) });
      continue;
    }
    const t = bodyTokens(d, true);
    const raw = docTokens(d);
    const stripped = raw > t ? `; the file is about ${fmt(raw)} tokens, but Claude Code strips block HTML comments before loading` : "";
    const id = usingClaude ? (it.dir === "" ? "root-claude-md" : "ancestor-claude-md") : it.dir === "" ? "agents-md-fallback" : "ancestor-agents-md";
    const b = behaviour(TOOL, id, "documented", usingClaude ? DOC.claudeMemoryLoad : DOC.claudeAgentsMd);
    const from = it.dir === cwd ? "" : ` (from ${where(it.dir)}, above the start folder)`;
    const note = usingClaude ? `project instructions${from}${stripped}` : `read because there is no CLAUDE.md (Claude Code 2.1.277 and later)${from}${stripped}`;
    steps.push({ path: d.path, kind: "file", trigger: "launch", when: launchWhen, tokens: t, scope: it.dir, counted: true, ...b, note });
    if (d.profile.lines > VENDOR.claudeMdTargetLines) warnings.push(`${d.path} is ${fmt(d.profile.lines)} lines; Claude Code recommends under ${VENDOR.claudeMdTargetLines}`);
    const hits = await expandImports(sandbox, d, seen, 1, deadline);
    pushImports(hits, "launch", launchWhen, it.dir, true, false);
    warnings.push(...missingImportWarnings(hits));
  }
  if (usingClaude) {
    // A CLAUDE.local.md on its own switches the fallback off too; say so instead of "there is a CLAUDE.md".
    const onlyLocal = counting.length > 0 && counting.every((c) => c.endsWith("CLAUDE.local.md"));
    // A link among them that asitis doesn't open: whether AGENTS.md loads hangs on what's in that file.
    const hangs = await hangsOn(files, switches);
    // A rule that imports it brings it in further down, with the rules.
    const viaRule = async (a: Doc): Promise<boolean> => {
      for (const c of switches.slice(counting.length)) if (await bringsIn(files, c, a)) return true;
      return false;
    };
    for (const d of chain) {
      const dot = (await files.hasFile(join(d, ".claude"), "AGENTS.md")) ? await files.doc(join(d, ".claude/AGENTS.md")) : null;
      if (dot && !seen.has(dot.file.real) && !(await viaRule(dot))) shadowedBy.set(dot.file.real, switches.find((c) => scopeOf(c) === d) ?? switches[switches.length - 1]!);
      if (dot && shadowedBy.has(dot.file.real)) skipped.push({ path: dot.path, reason: hangs ? `Claude Code skips it ${hangs.unless}` : "a CLAUDE.md in the start folder or above switches off the AGENTS.md fallback, and no CLAUDE.md imports it", ...behaviour(TOOL, "agents-md-shadowed", "documented", DOC.claudeAgentsMd) });
      if (dot && shadowedBy.has(dot.file.real) && !hangs) shadowed.push({ entry: skipped.at(-1)! });
      const rel = join(d, "AGENTS.md");
      const agents = (await files.hasFile(d, "AGENTS.md")) ? await files.doc(rel) : null;
      if (!agents || seen.has(agents.file.real) || (await viaRule(agents))) continue;
      const by = (counting.length ? counting : switches).find((c) => scopeOf(c) === d) ?? (counting.length ? counting : switches).at(-1)!;
      shadowedBy.set(agents.file.real, by);
      if (hangs) {
        warnings.push(`Claude Code skips ${dp(agents.path)} here ${hangs.unless}, so ${dp(agents.path)} isn't counted`);
        ignored.push({ real: agents.file.real, warning: warnings.length - 1 });
        skipped.push({ path: agents.path, reason: `Claude Code skips it ${hangs.unless}`, ...behaviour(TOOL, "agents-md-shadowed", "documented", DOC.claudeAgentsMd) });
        continue;
      }
      const msg = onlyLocal
        ? `Claude Code ignores ${agents.path} here: ${by} switches off the AGENTS.md fallback just as a CLAUDE.md would, and it does not import AGENTS.md. Add the line @AGENTS.md to ${by}, or set Project instructions to claude-md-and-agents-md`
        : namedInRules(by)
          ? `Claude Code ignores ${agents.path} here: ${by} counts as a CLAUDE.md, and it does not import AGENTS.md. Rename that rule, or import AGENTS.md from it`
        : d === ""
          ? "Claude Code ignores AGENTS.md here: there is a CLAUDE.md and it does not import AGENTS.md. Add the line @AGENTS.md to CLAUDE.md if both should share instructions"
          : `Claude Code ignores ${agents.path} here: there is a CLAUDE.md in this folder or above and none imports it. Add the line @AGENTS.md to a CLAUDE.md next to it if both should share instructions`;
      warnings.push(msg);
      ignored.push({ real: agents.file.real, warning: warnings.length - 1 });
      skipped.push({ path: agents.path, reason: `${by} switches off the AGENTS.md fallback, and ${onlyLocal || namedInRules(by) ? "it does not import AGENTS.md" : "no CLAUDE.md imports it"}`, ...behaviour(TOOL, "agents-md-shadowed", "documented", DOC.claudeAgentsMd) });
      shadowed.push({ entry: skipped.at(-1)!, warning: warnings.length - 1 });
    }
  }

  let gaveUp = "";
  /** Where a rule that's reached through a link really is, or null for one that's where it says. */
  const realRel = (d: Doc): string | null => {
    const r = path.relative(sandbox.primary.real, d.file.real).split(path.sep).join("/");
    return r === d.file.rel ? null : r;
  };
  // 2. Rules and the auto memory index, in walk order (as context_budget has always listed them).
  for (const d of ctx.docs) {
    if ((d.kind.kind === "claude-rule" || namedInRules(d.file.rel)) && d.file.root === sandbox.primary && !seen.has(d.file.real)) {
      const scope = scopeOf(d.file.rel);
      if (!d.file.rel.endsWith(".md")) {
        const other = ctx.docs.some((x) => x.file.real === d.file.real && x.kind.kind === "claude-rule" && x.file.rel.endsWith(".md"));
        if (!other) skipped.push({ path: d.path, reason: RULE_ENDING, ...behaviour(TOOL, "rule-ending", "documented", DOC.claudeRules) });
        continue;
      }
      if (nothingToLoad(d)) {
        skipped.push({ path: d.path, reason: nothingWords(d), ...behaviour(TOOL, "nothing-to-load", "documented", DOC.claudeMemoryLoad) });
        continue;
      }
      const patterns = rulePatterns(d);
      const scoped = patterns.length > 0;
      const onChain = within(cwd, scope);
      const below = !onChain && within(scope, cwd);
      if (!onChain && !below) {
        skipped.push({ path: d.path, reason: `rule for ${where(scope)}, which is not the start folder, above it or below it`, ...behaviour(TOOL, "sibling-rules", "assumed", DOC.claudeRules) });
        continue;
      }
      if (d.file.buf.length > VENDOR.claudeMaxFileBytes) {
        skipped.push({ path: d.path, reason: "over 4 MiB; Claude Code skips files this large", basis: "documented", source: DOC.claudeTooLarge });
        continue;
      }
      const real = realRel(d);
      if (real !== null && !within(real, cwd)) {
        skipped.push({ path: d.path, reason: linkedOutside(real), ...behaviour(TOOL, "linked-rule-outside", "documented", DOC.claudeRules) });
        continue;
      }
      if (!scoped && onChain) {
        seen.add(d.file.real);
        byRule.add(d.file.real);
        const id = scope === "" ? "rules-no-paths-launch" : "ancestor-rules-launch";
        const b = behaviour(TOOL, id, scope === "" ? "documented" : "assumed", DOC.claudeRules);
        steps.push({ path: d.path, kind: "file", trigger: "launch", when: launchWhen, tokens: bodyTokens(d, true), scope, counted: true, ...b, note: claudeOf(d).how === "unsure" ? "counted as a rule without paths; its frontmatter isn't valid YAML, and asitis can't say whether Claude Code reads paths from it" : claudeOf(d).data["paths"] ? "rule whose paths hold nothing back, so it loads every session" : "rule without paths, so it loads every session" });
        const hits = await expandImports(sandbox, d, seen, 1, deadline);
        pushImports(hits, "launch", launchWhen, scope, true, false);
        for (const h of hits) if (h.doc) byRule.add(h.doc.file.real);
        warnings.push(...missingImportWarnings(hits));
        continue;
      }
      const limit = onDemandLimit(stripBlockComments(d), d.path);
      if (limit) warnings.push(limit);
      if (!scoped) {
        const b = behaviour(TOOL, "nested-rules-on-read", "documented", DOC.claudeRules);
        steps.push({ path: d.path, kind: "file", trigger: "on-read", when: readWhen(scope), tokens: bodyTokens(d, true), scope, counted: false, ...b, note: "nested rule without paths" });
        seen.add(d.file.real);
        const hits = await expandImports(sandbox, d, seen, 1, deadline);
        pushImports(hits, "on-read", readWhen(scope), scope, false, true);
        warnings.push(...missingImportWarnings(hits));
        continue;
      }
      const m = countClaude(ctx, patterns, scope, cwd);
      const c = m.gaveUp ? null : claudePaths(patterns);
      const never = c !== null && !c.lines.some((l) => !l.negated) && !c.unsure.length;
      if (m.gaveUp && !gaveUp) warnings.push(gaveUp = `asitis stopped counting the files some rules' paths match, such as ${dp(d.path)}: there's more to match than it does in one run`);
      const b = behaviour(TOOL, "path-rules-on-match", "documented", DOC.claudePathRules);
      const shown = patterns.slice(0, 5).join(", ");
      if (never) skipped.push({ path: d.path, reason: c!.dead.length ? `paths ${c!.dead.slice(0, 2).map(deadWords).join("; ")}` : "its paths name no files to match, only comments or files to leave out", ...behaviour(TOOL, "path-rules-dead", "documented", DOC.claudePathRules) });
      else steps.push({
        path: d.path,
        kind: "file",
        trigger: "on-match",
        when: `when Claude reads or edits a file matching ${shown}${patterns.length > 5 ? ", ..." : ""}${scope ? ` (relative to ${scope})` : ""}`,
        patterns,
        matches: m.count,
        tokens: bodyTokens(d, true),
        scope,
        counted: false,
        ...b,
        note: "rule with paths",
      });
      if (never) seen.add(d.file.real);
      const hits = await expandImports(sandbox, d, seen, 1, deadline);
      if (onChain) for (const h of hits) if (h.doc) byRule.add(h.doc.file.real);
      pushImports(hits, onChain ? "launch" : "on-read", onChain ? launchWhen : readWhen(scope), scope, onChain, !onChain);
      warnings.push(...missingImportWarnings(hits));
      continue;
    }
    // A MEMORY.md inside the project is linted, but Claude Code loads auto memory only from ~/.claude/projects/<project>/memory/.
    if (d.kind.kind === "memory-index" && inMemoryFolder(d.file.rel, !!d.file.root.extra)) {
      const m = memoryIndexLoad(d);
      const tokens = approxTokens(m.text ? `${m.text}\n` : "");
      const cut: Cut | undefined = m.cutBy ? { at: m.cutBy === "lines" ? VENDOR.memoryIndexLines : VENDOR.memoryIndexChars, unit: m.cutBy, reason: `Claude Code loads the first ${MEMORY_LIMIT} of MEMORY.md`, tokensWhole: docTokens(d) } : undefined;
      steps.push({ path: d.path, kind: "file", trigger: "launch", when: launchWhen, tokens, ...(cut ? { cut } : {}), scope: "", counted: true, ...behaviour(TOOL, "memory-index", "documented", DOC.claudeMemory), note: `auto memory index, first ${MEMORY_LIMIT}` });
    }
  }

  // 3. The skill, command and subagent listing.
  let listing = 0;
  let listed = 0;
  let nested = 0;
  let nestedOther = 0;
  let notLoaded = 0;
  const nestedListing = new Map<string, { holders: string[]; tokens: number; n: number }>();
  type Place = ItemPlace["at"];
  const git = atRoot ? null : await gitRootOf(files, cwd);
  const placeOf = (d: Doc): Place => {
    const it = claudeItem(d.file.rel);
    if (!it) return "no";
    if (within(cwd, it.holder)) return git === null || within(it.holder, git) ? "yes" : "above";
    if (within(it.holder, cwd)) return "nested";
    return "sibling";
  };
  // One file can have several paths: .agents/skills and .claude/skills both links to ../skills, or a
  // skill linked twice. It loads if any path is one Claude Code reads, and it counts once: 2.1.357
  // lists a skill reached through two links in .claude/skills under one name (checked 26 December 2026).
  const RANK: Record<Place, number> = { yes: 0, nested: 1, sibling: 2, above: 3, no: 4 };
  const items = new Map<string, { d: Doc; at: Place; holders: string[] }>();
  for (const d of ctx.docs) {
    if (d.kind.kind !== "skill" && d.kind.kind !== "claude-command" && d.kind.kind !== "claude-agent") continue;
    const at = placeOf(d);
    const known = items.get(d.file.real);
    const holder = claudeItem(d.file.rel)?.holder;
    if (!known || RANK[at] < RANK[known.at]) items.set(d.file.real, { d, at, holders: holder === undefined ? [] : [holder] });
    else if (at === known.at && holder !== undefined && !known.holders.includes(holder)) known.holders.push(holder);
  }
  for (const { d, at, holders } of items.values()) {
    const k = d.kind.kind;
    const it = claudeItem(d.file.rel);
    if (at === "nested") {
      if (k === "skill") {
        nested++;
        const t = skillListingTokens(d);
        const key = holders.sort().join("\0");
        const g = nestedListing.get(key) ?? { holders, tokens: 0, n: 0 };
        g.tokens += t;
        g.n++;
        nestedListing.set(key, g);
      } else {
        nestedOther++;
        skipped.push({ path: d.path, reason: `${it!.what === "agent" ? "subagent" : "command"} in a nested .claude folder (${it!.holder}); Claude Code loads these from the start folder and the folders above it only`, ...behaviour(TOOL, "nested-commands", "assumed", DOC.claudeSkills) });
      }
      continue;
    }
    if (at === "above") {
      skipped.push({ path: d.path, reason: `above ${git}, the Git root; Claude Code looks for ${it!.what === "agent" ? "subagent" : it!.what}s up to there and no further`, ...behaviour(TOOL, "items-above-git-root", "documented", DOC.claudeSkills) });
      continue;
    }
    if (at === "sibling") {
      skipped.push({ path: d.path, reason: `in ${it!.holder}/.claude, which is not the start folder, above it or below it`, ...behaviour(TOOL, "sibling-skills", "documented", DOC.claudeSkills) });
      continue;
    }
    if (at === "no") {
      notLoaded++;
      const rel = d.file.rel;
      const plugin = /(^|\/)\.(?:claude|agents)\//.test(rel) ? null : await pluginOf(files, rel);
      const reason = plugin
        ? pluginWords(plugin)
        : /(^|\/)\.agents\/skills\//.test(rel)
        ? ".agents/skills is a shared skills folder that Copilot and Antigravity read; Claude Code reads skills only from .claude/skills"
        : "SKILL.md outside .claude/skills/ (a plugin, or an Agent Skills repository); Claude Code does not load it from here";
      skipped.push({ path: d.path, reason, ...behaviour(TOOL, /(^|\/)\.agents\/skills\//.test(rel) ? "agents-skills-not-read" : "skill-outside", "documented", /(^|\/)\.agents\/skills\//.test(rel) ? DOC.vscodeSkills : DOC.claudeSkills) });
      continue;
    }
    const t = k === "skill" || k === "claude-command" ? skillListingTokens(d) : agentListingTokens(d);
    if (t > 0) { listing += t; listed++; }
  }
  if (nested) warnings.push(`${nested === 1 ? "1 skill sits" : `${nested} skills sit`} in a nested .claude/skills folder and ${nested === 1 ? "loads" : "load"} only once Claude works in that folder; not counted`);
  if (nestedOther) warnings.push(`${nestedOther === 1 ? "1 command or subagent sits" : `${nestedOther} commands or subagents sit`} in a nested .claude folder; Claude Code does not load ${nestedOther === 1 ? "it" : "them"} in a session started at ${atRoot ? "the project root" : "this folder"}; not counted`);
  if (notLoaded && !ctx.walk.aliasCut) warnings.push(`${notLoaded === 1 ? "1 SKILL.md is" : `${notLoaded} SKILL.md files are`} outside .claude/skills/, so Claude Code does not load ${notLoaded === 1 ? "it" : "them"} from here (for example a plugin or an Agent Skills repository); not counted`);
  if (listed) {
    const b = behaviour(TOOL, chain.length > 1 ? "ancestor-skills" : "skills-launch", "documented", DOC.claudeSkills);
    steps.push({ path: `Skill listing (${listed} ${listed === 1 ? "entry" : "entries"})`, kind: "listing", trigger: "launch", when: launchWhen, tokens: listing, scope: cwd, counted: true, ...b, note: "names and descriptions of skills, commands and subagents; bodies load on use" });
  }
  for (const [, g] of [...nestedListing].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const holder = g.holders[0]!;
    // The same skills linked into several packages: one line, since they join the listing once.
    const others = g.holders.length > 3 ? ` and ${g.holders.length - 1} more folders` : g.holders.slice(1).map((h) => ` or ${h}`).join("");
    steps.push({ path: `Skill listing from ${holder}/.claude/skills${others ? `${others} (same files)` : ""} (${g.n} ${g.n === 1 ? "entry" : "entries"})`, kind: "listing", trigger: "on-read", when: `${readWhen(holder)}${others}`, tokens: g.tokens, scope: holder, counted: false, ...behaviour(TOOL, "nested-skills-on-read", "documented", DOC.claudeSkills), note: "nested skills join the listing once Claude works in that folder" });
  }

  // 4. Instruction files below the start folder: on demand.
  const belowDirs = new Map<string, Doc[]>();
  for (const d of primary) {
    const base = d.file.rel.slice(d.file.rel.lastIndexOf("/") + 1);
    if (base !== "CLAUDE.md" && base !== "CLAUDE.local.md" && base !== "AGENTS.md") continue;
    if (namedInRules(d.file.rel)) continue; // a rule, handled above
    const scope = dirOf(d.file.rel).replace(/(?:^|\/)\.claude$/, "");
    const inDotClaude = dirOf(d.file.rel) !== scope;
    if (base === "CLAUDE.local.md" && inDotClaude) {
      skipped.push({ path: d.path, reason: "Claude Code does not read CLAUDE.local.md inside .claude/; move it next to CLAUDE.md", basis: "documented", source: DOC.claudeMemory });
      continue;
    }
    if (within(cwd, scope)) continue; // in the chain: handled above
    if (!within(scope, cwd)) {
      if (base !== "AGENTS.md" || !seen.has(d.file.real)) skipped.push({ path: d.path, reason: `in ${scope}, which is not the start folder, above it or below it`, ...behaviour(TOOL, "sibling-claude-md", "documented", DOC.claudeMemoryLoad) });
      continue;
    }
    const g = belowDirs.get(scope) ?? [];
    g.push(d);
    belowDirs.set(scope, g);
  }
  const order = (d: Doc): number => {
    const r = d.file.rel;
    return r.endsWith("/.claude/CLAUDE.md") ? 1 : r.endsWith("CLAUDE.local.md") ? 2 : r.endsWith("AGENTS.md") ? 3 : 0;
  };
  for (const scope of [...belowDirs.keys()].sort()) {
    if (deadline?.expired || ctx.launchOnly) break;
    const ds = belowDirs.get(scope)!.sort((a, b) => order(a) - order(b));
    const own = ds.some((d) => !d.file.rel.endsWith("AGENTS.md") && !nothingToLoad(d));
    for (const d of ds) {
      if (seen.has(d.file.real)) continue;
      const isAgents = d.file.rel.endsWith("AGENTS.md");
      if (nothingToLoad(d)) {
        skipped.push({ path: d.path, reason: nothingWords(d), ...behaviour(TOOL, "nothing-to-load", "documented", DOC.claudeMemoryLoad) });
        continue;
      }
      if (isAgents) {
        const above = [...(await claudeFilesIn(files, scope)), ...[...switches].reverse()];
        if (above.length) {
          let imported = false;
          for (const c of above) if (await bringsIn(files, c, d)) { imported = true; break; }
          if (!imported) shadowedBy.set(d.file.real, above[0]!);
          const hangs = imported ? null : await hangsOn(files, above);
          if (!imported) skipped.push({ path: d.path, reason: hangs ? `Claude Code skips it ${hangs.unless}` : own ? `Claude Code reads the CLAUDE.md in ${scope} instead` : `${above[0]} switches off the AGENTS.md fallback for this folder`, ...behaviour(TOOL, "agents-md-shadowed", "documented", DOC.claudeAgentsMd) });
          if (!imported && !hangs) shadowed.push({ entry: skipped.at(-1)! });
          continue;
        }
      }
      if (d.file.buf.length > VENDOR.claudeMaxFileBytes) {
        skipped.push({ path: d.path, reason: "over 4 MiB; Claude Code skips files this large", basis: "documented", source: DOC.claudeTooLarge });
        continue;
      }
      seen.add(d.file.real);
      const limit = onDemandLimit(stripBlockComments(d), d.path);
      if (limit) warnings.push(limit);
      const b = behaviour(TOOL, isAgents ? "nested-agents-md-on-read" : "nested-claude-md-on-read", "documented", isAgents ? DOC.claudeAgentsMd : DOC.claudeMemoryLoad);
      steps.push({ path: d.path, kind: "file", trigger: "on-read", when: readWhen(scope), tokens: bodyTokens(d, true), scope, counted: false, ...b, note: isAgents ? "subfolder AGENTS.md, read because that folder has no CLAUDE.md" : "subfolder instructions" });
      const hits = await expandImports(sandbox, d, seen, 1, deadline);
      pushImports(hits, "on-read", readWhen(scope), scope, false, true);
      warnings.push(...missingImportWarnings(hits));
    }
  }

  // 5. Files Claude Code never reads, from the name list (they are not steering files to the walk).
  for (const rel of ctx.names ?? []) {
    const base = rel.slice(rel.lastIndexOf("/") + 1);
    let reason = "";
    if (base === "AGENTS.override.md") reason = "Claude Code never reads AGENTS.override.md (Codex reads it in place of AGENTS.md)";
    else if (base === "AGENTS.local.md") reason = "Claude Code never reads AGENTS.local.md";
    else if (/(^|\/)\.agents\/rules\/[^/]+\.md$/i.test(rel)) reason = ".agents/rules is Antigravity's rules folder; Claude Code never reads files under .agents/";
    else if (/(^|\/)\.agents\/(?!skills\/)[^/]+\.md$/i.test(rel)) reason = "Claude Code never reads files under .agents/";
    if (reason) skipped.push({ path: rel, reason, ...behaviour(TOOL, "variants-never-read", "documented", /\.agents\/rules/.test(rel) ? DOC.antigravityRules : DOC.claudeAgentsMd) });
  }

  // 6. REVIEW.md (Code Review docs, read 23 December 2026): read by Code Review and /code-review
  // (root file from v2.1.333, subfolder files from v2.1.334), never by a coding session.
  for (const d of primary) {
    if (d.kind.kind !== "review-md") continue;
    const rootFile = d.file.rel === "REVIEW.md";
    const scope = rootFile ? "" : dirOf(d.file.rel);
    steps.push({ path: d.path, kind: "file", trigger: "on-invoke", when: rootFile ? "only when /code-review or Code Review runs" : `only when /code-review or Code Review looks at a change under ${scope}`, tokens: docTokens(d), scope, counted: false, basis: "documented", source: DOC.claudeReviewMd, note: rootFile ? "review instructions" : "subfolder review instructions" });
  }

  if (unread.length) {
    const names = unreadNames(unread);
    for (const { entry, warning } of shadowed) {
      entry.reason += `. ${names} could import it: ${unreadBy(unread)}`;
      if (warning !== undefined) warnings[warning] = warnings[warning]!.replace(" here: ", ` here, unless ${ifImported(unread, "it")}: `);
    }
    const one = unread.length === 1;
    warnings.push(`${unreadNames(unread, "and")} ${one ? "is" : "are"} imported by ${new Set(unread.map((u) => u.by)).size === 1 ? dp(unread[0]!.by) : "files that load"}, and asitis doesn't open ${one ? "it" : "them"}. Claude Code follows the imports in ${one ? "it" : "them"} too, so anything ${one ? "it brings" : "they bring"} in is missing here`);
  }

  if (external.length) {
    const first = external.slice(0, 3).join(", ");
    const one = external.length === 1;
    warnings.push(`${external.length === 1 ? "1 import points" : `${external.length} imports point`} outside ${where(cwd)} (${first}${external.length > 3 ? ", ..." : ""}). Claude Code loads ${one ? "it" : "them"} only after you approve external imports, which it asks once per project in an interactive session; claude -p never asks, so in scripts and CI ${one ? "it loads" : "they load"} only if someone already said yes. Start Claude higher up, or move ${one ? "the file" : "the files"} inside ${where(cwd)}`);
  }

  const wrong = new Set(ignored.filter((i) => byRule.has(i.real)).map((i) => i.warning));
  const notes = [
    ...(external.length ? ["Your answer to Claude Code's external-imports question is stored in your own Claude Code config, which AsItIs does not read, so those imports are listed as waiting for it."] : []),
    "Files above the project folder and in your home folder (~/.claude/CLAUDE.md, personal skills, plugins) are not shown.",
    "claudeMdExcludes and the Project instructions setting live in settings files AsItIs does not read; this assumes the defaults.",
  ];
  return { tool: TOOL, cwd, steps, skipped, warnings: warnings.filter((_, i) => !wrong.has(i)), notes, items: new Map([...items].map(([real, x]) => [real, { at: x.at, holders: x.holders }])), shadowedBy, unread, refused };
}

/** For tests and the text view: the folder part of a display path. */
export const folderOf = (p: string): string => path.posix.dirname(p);
