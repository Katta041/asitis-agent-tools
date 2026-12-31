// Drift and sync checks across AGENTS.md, CLAUDE.md, GEMINI.md, Cursor rules and Copilot
// instructions (F7). Owner: WP4. Markdown only: it reads steering files and lists folders, and
// runs on every project lint (no include needed).
//
// Vendor behaviour these rules rest on (all read 14 October 2026):
// - Claude Code memory docs, "AGENTS.md" (https://code.claude.com/docs/en/memory#agents-md):
//   from v2.1.277 Claude Code reads AGENTS.md "only when you have no CLAUDE.md in your working
//   directory or above it". A CLAUDE.md, .claude/CLAUDE.md or CLAUDE.local.md there counts;
//   ~/.claude/CLAUDE.md, managed CLAUDE.md and .claude/rules/ do not. A CLAUDE.md that imports
//   AGENTS.md, or is symlinked to it, gives Claude the AGENTS.md content. "Not read:
//   AGENTS.local.md, AGENTS.override.md, or anything under a .agents/ directory". The Project
//   instructions value claude-md-and-agents-md makes Claude read both. Rechecked 15 October 2026:
//   memory, "Choose which instruction files load", says to type /config and set Project
//   instructions to claude-md-and-agents-md, so the messages below can point there. Rechecked
//   22 December 2026: still true; the setting now has four values (claude-md-or-agents-md, the
//   default, claude-md-and-agents-md, claude-md, managed-only). Devin Desktop (Windsurf) does read
//   AGENTS.local.md as an always-on rule (https://docs.devin.ai/desktop/devin-local/customizations).
// - claude-code issue 96117: a CLAUDE.local.md alone switches the AGENTS.md fallback off.
// - Canary, 22 December 2026, Claude Code 2.1.355, 6 of 6 runs each: with a CLAUDE.md at the repo
//   root, a nested pkg/AGENTS.md with no pkg/CLAUDE.md never loads, not at start and not after
//   Claude reads pkg/index.ts with the Read tool, and the same when the root CLAUDE.md is just
//   @AGENTS.md. A pkg/CLAUDE.md containing @AGENTS.md, or a pkg/CLAUDE.md symlinked to
//   pkg/AGENTS.md, loads it once Claude reads a file in pkg (3 of 3 runs each). The nested messages
//   below recommend only those two; the /config setting was not tested for this case.
// - Codex AGENTS.md guide (https://learn.chatgpt.com/docs/agent-configuration/agents-md) and
//   codex-rs/core/src/agents_md.rs: from the project root down to the working folder, one file per
//   folder (AGENTS.override.md, else AGENTS.md), joined root first, empty files skipped, and one
//   project_doc_max_bytes budget (32 KiB) for the whole chain: the file that crosses it is cut and
//   deeper files are dropped.

import path from "node:path";
import type { Doc } from "../doc.js";
import { dp, q } from "../escape.js";
import { CAPS, VENDOR } from "../limits.js";
import { forEachRule, type Issue } from "../lint.js";
import type { CheckContext, ExtraFile, ProjectCheck } from "../project.js";
import { preview } from "../redact.js";
import { lineOfByte } from "../text.js";
import { notProjectInstructions } from "../places.js";
import { bringsIn, CodexChain, codexFile, countingFiles, countingRules, chainTo, dirOf, hangsOn, namedInRules, scopeOf, FileIndex as Files, importTargets, join, parentOf } from "../load/files.js";
import { codexSettings } from "../load/codex-chain.js";
import { isRule, RuleImports } from "../load/rule-imports.js";
import { DOC } from "../load/sources.js";
import { ifImported, unreadBy, unreadImports } from "../load/unread.js";

export interface DriftOptions {
  /**
   * instruction-drift fires only when two mirrored files share at least this share of their rules
   * (Jaccard: shared rules over all distinct rules in either file). Below it the files are taken as
   * unrelated and stay silent.
   */
  jaccard: number;
  /** Shared rules a pair needs before it counts as mirrored at all, so two tiny files never alert. */
  minShared: number;
  /** Rules listed per mirrored pair. */
  maxPerPair: number;
}

export const DRIFT_DEFAULTS: DriftOptions = { jaccard: 0.5, minShared: 3, maxPerPair: 10 };

type Tool = "claude" | "agents" | "gemini" | "copilot" | "cursor";

const TOOL_LABEL: Record<Tool, string> = {
  claude: "Claude Code",
  agents: "Codex",
  gemini: "Gemini CLI",
  copilot: "Copilot",
  cursor: "Cursor",
};

interface Member {
  doc: Doc;
  /** Root-relative POSIX folder the file applies to ("" for the root). */
  scope: string;
  tool: Tool;
  /** A whole instruction file (CLAUDE.md, AGENTS.md, GEMINI.md, copilot-instructions, .cursorrules) rather than one rule file of several. */
  full: boolean;
}

export interface Rules {
  /** Normalised rule text to its first line and preview. */
  all: Map<string, { line: number; preview: string }>;
  pos: Map<string, { line: number; preview: string }>;
  neg: Map<string, { line: number; preview: string }>;
}

const fmt = (x: number): string => x.toLocaleString("en-US");
const quote = (text: string): string => q(preview(text, 80), 80);

/** The folder a steering file applies to and the tool that reads it, or null for kinds drift ignores. */
function memberOf(doc: Doc): Member | null {
  const rel = doc.file.rel;
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  let dir = dirOf(rel);
  const inDotClaude = dir === ".claude" || dir.endsWith("/.claude");
  if (inDotClaude) dir = dirOf(dir);
  // CLAUDE.local.md is personal and meant to differ from the shared files; it is left out of
  // contradiction and drift checks. .claude/CLAUDE.local.md is not a location Claude Code reads.
  if (base === "CLAUDE.md") return { doc, scope: dir, tool: "claude", full: true };
  if (base === "AGENTS.md") return { doc, scope: dir, tool: "agents", full: true };
  if (base === "GEMINI.md" && !inDotClaude) return { doc, scope: dir, tool: "gemini", full: true };
  if (rel === ".github/copilot-instructions.md") return { doc, scope: "", tool: "copilot", full: true };
  if (doc.kind.kind === "cursor-legacy" && doc.kind.load === "every-session") return { doc, scope: "", tool: "cursor", full: true };
  // Always-apply Cursor rules and Claude Code rules without paths load every session at the root.
  if (doc.kind.kind === "cursor-rule" && doc.kind.load === "every-session") return { doc, scope: "", tool: "cursor", full: false };
  if (doc.kind.kind === "claude-rule" && doc.kind.load === "every-session") {
    const at = rel.lastIndexOf(".claude/rules/");
    return { doc, scope: at <= 0 ? "" : rel.slice(0, at - 1), tool: "claude", full: false };
  }
  return null;
}

export function rulesOf(doc: Doc): Rules {
  const r: Rules = { all: new Map(), pos: new Map(), neg: new Map() };
  forEachRule(doc, (u) => {
    if (!u.rule && !u.pol) return;
    if (!r.all.has(u.norm)) r.all.set(u.norm, { line: u.line, preview: u.preview });
    const p = u.pol;
    if (!p || p.core.length < 4) return;
    const m = p.neg ? r.neg : r.pos;
    if (!m.has(p.core)) m.set(p.core, { line: u.line, preview: u.preview });
  });
  return r;
}

/**
 * One cause often hits many files at once (a root CLAUDE.md shadowing 60 nested AGENTS.md files, or
 * a long root AGENTS.md cutting every package file). Up to GROUP_MAX files of a group get a
 * finding each; a larger group gets one finding, on the first file, that names the others.
 */
const GROUP_MAX = 3;

export interface Pending {
  path: string;
  issue: Issue;
  extra?: ExtraFile;
}

export function emitGroup(ctx: CheckContext, items: Pending[], groupMessage: (others: string) => string): void {
  items.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (items.length <= GROUP_MAX) {
    for (const it of items) ctx.report(it.path, it.issue, it.extra);
    return;
  }
  const rest = items.slice(1);
  const shown = rest.slice(0, 2).map((x) => dp(x.path)).join(", ");
  const others = `${fmt(rest.length)} more (${shown}${rest.length > 2 ? ` and ${fmt(rest.length - 2)} ${rest.length - 2 === 1 ? "other" : "others"}` : ""})`;
  const first = items[0]!;
  ctx.report(first.path, { ...first.issue, message: groupMessage(others) }, first.extra);
}

/**
 * Share of lines two files have in common (as a multiset, blank lines ignored), from 0 to 1. Linear
 * in the size of both files.
 */
export function lineSimilarity(a: string, b: string): number {
  const count = (t: string): Map<string, number> => {
    const m = new Map<string, number>();
    for (const raw of t.split("\n")) {
      const l = raw.trim();
      if (l) m.set(l, (m.get(l) ?? 0) + 1);
    }
    return m;
  };
  const ma = count(a);
  const mb = count(b);
  let shared = 0;
  let total = 0;
  for (const [l, n] of ma) {
    shared += Math.min(n, mb.get(l) ?? 0);
    total += n;
  }
  for (const n of mb.values()) total += n;
  return total === 0 ? 1 : (2 * shared) / total;
}

/**
 * Share of the non-blank lines of `a` that also appear in `b` (as a multiset), from 0 to 1. Linear.
 * An AGENTS.md that is an older or shorter copy of the CLAUDE.md beside it scores high here even
 * when lineSimilarity is low because CLAUDE.md grew (pubkey/rxdb: 201 of 215 lines).
 */
export function lineContainment(a: string, b: string): number {
  const have = new Map<string, number>();
  for (const raw of b.split("\n")) {
    const l = raw.trim();
    if (l) have.set(l, (have.get(l) ?? 0) + 1);
  }
  let total = 0;
  let found = 0;
  for (const raw of a.split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    total++;
    const n = have.get(l) ?? 0;
    if (n > 0) {
      found++;
      have.set(l, n - 1);
    }
  }
  return total === 0 ? 1 : found / total;
}

/** At or above this share of its lines already in the CLAUDE.md beside it, a shadowed AGENTS.md loses Claude next to nothing. */
const CONTAINED = 0.8;

/**
 * An AGENTS.md that only sends the reader to CLAUDE.md ("See [CLAUDE.md](./CLAUDE.md) for project
 * documentation", hindsightai/hindsight): at most 3 lines besides headings, one names CLAUDE.md,
 * and none of the others is a list item or longer than a short sentence. Claude Code reads CLAUDE.md anyway, so nothing is lost.
 */
function pointsToClaudeMd(text: string): boolean {
  if (text.length > 4000) return false;
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  // Every other line is short prose (a sentence about the project), not a list of instructions.
  return lines.length > 0 && lines.length <= 3 && lines.some((l) => /\bCLAUDE\.md\b/.test(l)) && lines.every((l) => /\bCLAUDE\.md\b/.test(l) || (l.length <= 120 && !/^(?:[-*+]|\d+[.)])\s/.test(l)));
}

/** The folder of another agent tool, where Claude Code isn't meant to find its instructions. */
const OTHER_TOOL_DIR = /(?:^|\/)(\.(?:codex|antigravity|gemini|opencode|cursor|windsurf|kiro))\//;

/**
 * Above this line similarity a CLAUDE.md is a near-copy of the AGENTS.md beside it: Claude already
 * gets that content, so "add @AGENTS.md" would load it twice. The 0.3.0 real-repo review found five
 * such pairs, all above 0.95.
 */
const NEAR_COPY = 0.9;

/** What checkShadowed found, for checkPairs: pairs it reported and near-copies it left to the drift check. */
interface ShadowResult {
  /** "agentsRel\0claudeRel" of every pair agents-md-shadowed reported. */
  shadowed: Set<string>;
  /** Same keys, for a CLAUDE.md that is a near-copy of the AGENTS.md beside it. */
  nearCopies: Set<string>;
}

/** What the 22 Dec 2026 canary showed for a nested AGENTS.md under a CLAUDE.md (see the top of this file). */
// github/copilot-cli issue 5762 (open, read 23 December 2026; tested by the reporter on Copilot CLI 1.0.125,
// no fix in the changelog up to 1.0.129): Copilot CLI reads both files and expands the import, so a
// CLAUDE.md with @AGENTS.md sends the guide twice. A symlink would load it once, but the finding is only made
// when the two files differ, and then a symlink drops one file's text, so the message doesn't offer it.
const COPILOT_TWICE = ". Copilot CLI reads both files, so with the import it loads AGENTS.md twice (github/copilot-cli issue 5762)";
const nestedWhy = (where: string): string => `An @AGENTS.md import in a CLAUDE.md loads only the file it names, and reading a file in ${where} does not load it either (tested 22 Dec 2026, Claude Code 2.1.355).`;

async function checkShadowed(ctx: CheckContext, files: Files, agentsDocs: Doc[]): Promise<ShadowResult> {
  const result: ShadowResult = { shadowed: new Set(), nearCopies: new Set() };
  // Nested AGENTS.md files with no CLAUDE.md of their own, by the CLAUDE.md above that shadows them.
  const nested = new Map<string, Pending[]>();
  /** For those groups, what goes in front when a file asitis doesn't open could import them. */
  const maybe = new Map<string, string>();
  /** The note for each AGENTS.md in another tool's folder. */
  const otherTools = new Map<string, string>();
  /** AGENTS.md files whose fate hangs on a CLAUDE.md that's a link asitis doesn't open. */
  const unsure = new Map<string, Pending[]>();
  const ruleImports = new RuleImports(files, ctx.sandbox, ctx.docs, ctx.deadline);
  const ruleDocs = ctx.docs.filter((d) => namedInRules(d.file.rel));
  const countingFor = async (rel: string): Promise<{ dir: string; counting: string[] }> => {
    let dir = dirOf(rel);
    if (dir === ".claude" || dir.endsWith("/.claude")) dir = dirOf(dir);
    return { dir, counting: [...(await countingFiles(files, dir)), ...countingRules(ruleDocs, dir)] };
  };
  // Instruction files anywhere in the project: one in a subfolder loads once Claude works there, and a file
  // it imports can bring in an AGENTS.md from any folder. loads and why count those the same way.
  let everywhere: Promise<string[]> | null = null;
  const loading = async (): Promise<string[]> => {
    const out = ctx.docs.filter((d) => !d.file.root.extra && ((d.kind.kind === "claude-md" && !d.file.rel.endsWith(".claude/CLAUDE.local.md")) || isRule(d.file.rel))).map((d) => d.file.rel);
    for (const d of agentsDocs) if (!/(?:^|\/)\.agents\//.test(d.file.rel) && !(await countingFor(d.file.rel)).counting.length) out.push(d.file.rel);
    return out;
  };
  for (const doc of agentsDocs) {
    if (ctx.deadline.expired) return result;
    // Claude Code memory docs (read 15 November 2026), "When Claude Code reads AGENTS.md": nothing under
    // a .agents/ folder is read, with or without a CLAUDE.md, so a CLAUDE.md is not what hides it.
    if (/(?:^|\/)\.agents\//.test(doc.file.rel)) continue;
    if (namedInRules(doc.file.rel)) continue; // loads as a rule
    const { dir, counting } = await countingFor(doc.file.rel);
    if (!counting.length) continue; // Claude Code reads this AGENTS.md itself
    let unknown = false;
    let covered = false;
    for (const c of counting) {
      const b = await bringsIn(files, c, doc);
      if (b === null) unknown = true;
      if (b) { covered = true; break; }
    }
    const rules = covered ? [] : await ruleImports.rulesFor(dir);
    if (await ruleImports.bring(rules, doc)) covered = true;
    if (ctx.deadline.expired) return result; // the rules weren't all looked at
    const hangs = covered ? null : await hangsOn(files, counting);
    if (hangs) {
      // Another tool's folder, or a file that only points to CLAUDE.md: nothing worth a note either way.
      if (OTHER_TOOL_DIR.test(doc.file.rel) || pointsToClaudeMd(doc.text)) continue;
      const folders = counting.map((c) => (namedInRules(c) ? scopeOf(c) : dirOf(c).replace(/(?:^|\/)\.claude$/, "")));
      const from = folders.some((f) => f === "" || f === dir) ? "" : folders.reduce((a, b) => (b.length < a.length ? b : a));
      const where = from ? ` in a session started in ${dp(from)} or below it` : "";
      const g = unsure.get(`${where}\0${hangs.unless}`) ?? [];
      g.push({ path: doc.path, issue: { severity: "info", rule: "agents-md-shadowed", message: `Claude Code skips this AGENTS.md${where} ${hangs.unless}. If Claude should read this one, check that file for a line that imports it. See ${DOC.claudeAgentsMd}`, line: 1 } });
      unsure.set(`${where}\0${hangs.unless}`, g);
      continue;
    }
    if (covered || unknown) continue;
    const onlyLocal = counting.every((c) => c.endsWith("CLAUDE.local.md"));
    const nearest = counting[0]!;
    const folderOf = (rel: string): string => (namedInRules(rel) ? scopeOf(rel) : dirOf(rel).replace(/(?:^|\/)\.claude$/, ""));
    const nearestDir = folderOf(nearest);
    // What switches it off for every session: a CLAUDE.md at the root or beside it. One in a folder in
    // between only does for a session started in that folder or below (run with 2.1.357, 28 December 2026).
    const always = counting.some((c) => folderOf(c) === "" || (folderOf(c) === dir && !namedInRules(c)));
    const top = counting.map(folderOf).reduce((a, b) => (b.length < a.length ? b : a));
    const importLine = `@${path.posix.relative(dirOf(nearest) || ".", doc.file.rel)}`;
    // A CLAUDE.md higher up loads every session; for a nested AGENTS.md the match is a CLAUDE.md
    // in its own folder, which Claude Code loads when it works there.
    const nearestDoc = await files.doc(nearest);
    // A CLAUDE.md that is a near-copy of this AGENTS.md already gives Claude its content; the
    // problem there is the two copies drifting, which checkPairs reports with the right advice.
    if (nearestDir === dir && nearestDoc && !onlyLocal && lineSimilarity(doc.text, nearestDoc.text) > NEAR_COPY) {
      result.nearCopies.add(`${doc.file.rel}\0${nearest}`);
      continue;
    }
    // An AGENTS.md beside the CLAUDE.md that only points to it, or whose lines are nearly all in it
    // already, hides nothing from Claude (top-1,000 sample, 23 Dec 2026: hindsightai/hindsight and
    // pubkey/rxdb). Lines that differ are left to instruction-drift in checkPairs.
    if (nearestDir === dir && nearestDoc && !onlyLocal) {
      if (pointsToClaudeMd(doc.text)) continue;
      if (lineContainment(doc.text, nearestDoc.text) >= CONTAINED) continue;
    }
    result.shadowed.add(`${doc.file.rel}\0${nearest}`);
    // Claude Code memory docs: a CLAUDE.md that tells Claude in words to read AGENTS.md only works if Claude decides to open it.
    const prose = nearestDir === dir && !!nearestDoc && /\b(?:read|follow|see|refer to|consult|check)\b[^.\n]{0,40}AGENTS\.md/i.test(nearestDoc.text) ? " (mentioning AGENTS.md in a sentence does not load it)" : "";
    const fix = nearestDir === dir ? `Add the line ${importLine} to ${dp(nearest)}${prose}` : `Add a CLAUDE.md next to it with the line @AGENTS.md`;
    const nestedMsg = `Claude Code never loads this AGENTS.md: ${dp(nearest)} sits above it, and a CLAUDE.md in this folder or above switches off the AGENTS.md fallback. ${nestedWhy("this folder")} Add ${dp(join(dir, "CLAUDE.md"))} with the line @AGENTS.md, or make it a symlink to AGENTS.md; Claude Code then loads this file when it reads a file in ${dp(dir)}. See ${DOC.claudeAgentsMd}`;
    const partly = `Claude Code skips this AGENTS.md in a session started in ${dp(top)} or below it, because of ${dp(nearest)}${onlyLocal ? ", for whoever has that file" : ""}. A session started higher up loads it when Claude reads a file in ${dp(dir)}. For both, ${nearestDir === dir ? `add the line ${importLine} to ${dp(nearest)}` : `add ${dp(join(dir, "CLAUDE.md"))} with the line @AGENTS.md, or make it a symlink to AGENTS.md`}. See ${DOC.claudeAgentsMd}`;
    const issue: Issue = !always
      ? { severity: "warning", rule: onlyLocal ? "claude-local-hides-agents-md" : "agents-md-shadowed", message: partly, line: 1 }
      : onlyLocal
      ? {
          severity: "warning",
          rule: "claude-local-hides-agents-md",
          message: `${dp(nearest)} switches off Claude Code's AGENTS.md fallback, so Claude Code skips this AGENTS.md for whoever has that file. ${fix}, or set Project instructions to claude-md-and-agents-md in /config`,
          line: 1,
        }
      : {
          severity: "warning",
          rule: "agents-md-shadowed",
          message: nearestDir === dir ? `Claude Code skips this AGENTS.md because ${dp(nearest)} exists, and a CLAUDE.md in this folder or above switches off its AGENTS.md fallback. ${fix}, or set Project instructions to claude-md-and-agents-md in /config${dir === "" ? COPILOT_TWICE : ""}` : nestedMsg,
          line: 1,
        };
    const unread = await unreadImports(files, [...counting, ...rules, ...(await (everywhere ??= loading()))]);
    const lead = (what: string): string => (unread.length ? `Unless ${ifImported(unread, what)} (${unreadBy(unread)}), ` : "");
    issue.message = lead("it") + issue.message;
    if (ruleImports.cut.size) issue.message += `. asitis didn't look at every rule: ${[...ruleImports.cut].slice(0, 3).map(dp).join(", ")} holds too many files, so one of the others may import it`;
    const other = OTHER_TOOL_DIR.exec(doc.file.rel)?.[1];
    if (nearestDir === dir) {
      ctx.report(doc.path, issue);
      continue;
    }
    if (other && issue.rule === "agents-md-shadowed") otherTools.set(doc.path, `${lead("it")}${always ? `Claude Code doesn't load this AGENTS.md, because of ${dp(nearest)}` : `Claude Code skips this AGENTS.md in a session started in ${dp(top)} or below it, because of ${dp(nearest)}, and loads it in one started higher up, when Claude reads a file in ${dp(dir)}`}. It's in ${dp(other)}, another tool's folder, so that's probably fine. If Claude should always read it, import it from ${dp(nearest)} with ${importLine}`);
    const key = `${issue.rule}\0${always ? "" : top}\0${nearest}`;
    const g = nested.get(key) ?? [];
    g.push({ path: doc.path, issue });
    nested.set(key, g);
    maybe.set(key, lead("them"));
  }
  for (const [key, items] of unsure) {
    const [where, unless] = key.split("\0") as [string, string];
    emitGroup(ctx, items, (others) => `Claude Code skips this AGENTS.md and ${others}${where}, each one ${unless}. If Claude should read them, check that file for lines that import them. See ${DOC.claudeAgentsMd}`);
  }
  for (const [key, items] of nested) {
    const [rule, top, nearest] = key.split("\0") as [string, string, string];
    // One by one, each of these is a note. A big group is one finding on its first file, and taking files
    // out of it would move that finding away from the baseline that covers it, so there only when all are.
    const theirs = items.filter((it) => otherTools.has(it.path));
    if (theirs.length === items.length || items.length <= GROUP_MAX) {
      for (const it of theirs) ctx.report(it.path, { ...it.issue, severity: "info", message: otherTools.get(it.path)! }, it.extra);
      if (theirs.length === items.length) continue;
      items.splice(0, items.length, ...items.filter((it) => !otherTools.has(it.path)));
    }
    const local = rule === "claude-local-hides-agents-md";
    emitGroup(ctx, items, (others) => maybe.get(key)! + (
      top
        ? `Claude Code skips this AGENTS.md and ${others} in a session started in ${dp(top)} or below it, because of ${dp(nearest)}${local ? ", for whoever has that file" : ""}. A session started higher up loads each one when Claude reads a file in its folder. For both, add a CLAUDE.md with the line @AGENTS.md next to each. See ${DOC.claudeAgentsMd}`
        : local
        ? `${dp(nearest)} switches off Claude Code's AGENTS.md fallback, so Claude Code skips this AGENTS.md and ${others} in subfolders for whoever has that file. Add a CLAUDE.md with the line @AGENTS.md next to each, or set Project instructions to claude-md-and-agents-md in /config`
        : `Claude Code never loads this AGENTS.md and ${others} in subfolders: ${dp(nearest)} sits above them, and a CLAUDE.md in a folder or above switches off the AGENTS.md fallback. ${nestedWhy("those folders")} Next to each, add a CLAUDE.md with the line @AGENTS.md, or make that CLAUDE.md a symlink to AGENTS.md; Claude Code then loads it when it reads a file in that folder. See ${DOC.claudeAgentsMd}`),
    );
  }
  return result;
}

interface Variant {
  rel: string;
  name: string;
}

async function checkVariants(ctx: CheckContext, files: Files, dirs: Iterable<string>, docs: readonly Doc[], variantDocs: Doc[]): Promise<void> {
  const found = new Map<string, Variant>();
  for (const d of variantDocs) found.set(d.file.rel, { rel: d.file.rel, name: d.file.rel.slice(d.file.rel.lastIndexOf("/") + 1) });
  if (ctx.discovered) {
    for (const dir of dirs) {
      if (ctx.deadline.expired) return;
      const l = await files.list(dir);
      if (!l) continue;
      for (const name of ["AGENTS.override.md", "AGENTS.local.md"]) if (await files.hasFile(dir, name)) found.set(join(dir, name), { rel: join(dir, name), name });
      const dotAgents = l.get(".agents");
      if (dotAgents === "dir" || dotAgents === "symlink") {
        const inner = await files.list(join(dir, ".agents"));
        for (const [name, type] of inner ?? []) {
          if ((type === "file" || type === "symlink") && /\.md$/i.test(name)) found.set(join(dir, `.agents/${name}`), { rel: join(dir, `.agents/${name}`), name: `.agents/${name}` });
        }
      }
    }
  }
  // A variant that a steering file links to or imports is reference material on purpose.
  const mentioned = (needle: string): boolean => docs.some((d) => d.text.includes(needle));
  for (const v of [...found.values()].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) {
    const dir = dirOf(v.rel);
    let message: string;
    if (v.name === "AGENTS.override.md") {
      if (docs.some((d) => d.kind.kind === "claude-md" && d.text.includes("@") && d.text.includes("AGENTS.override.md"))) continue;
      const beside = await files.hasFile(dir, "AGENTS.md");
      message = beside
        ? "Codex reads this file instead of the AGENTS.md beside it, and Claude Code never reads AGENTS.override.md, so the two agents follow different instructions in this folder. Merge it into AGENTS.md if both should see it"
        : "Only Codex reads AGENTS.override.md; Claude Code never reads it. Rename it to AGENTS.md if every agent should see these instructions";
    } else if (v.name === "AGENTS.local.md") {
      if (mentioned("AGENTS.local.md")) continue;
      // Devin customizations and CLI rules pages (read 22 December 2026): AGENTS.local.md is "loaded
      // alongside AGENTS.md with the same always-on behavior", meant for personal rules kept out of git.
      message = "Claude Code and Codex never read AGENTS.local.md; only Devin (Desktop and CLI, formerly Windsurf) loads it, as an always-on rule. Keep it out of git if it is personal, or merge it into AGENTS.md if every agent should follow it";
    } else {
      if (mentioned(v.name) || mentioned(v.rel)) continue;
      message = `Claude Code never reads files under .agents/ as instructions, and Codex reads only AGENTS.md or AGENTS.override.md in each folder, so this file loads only if a loaded file links to it`;
    }
    const d = await files.doc(v.rel);
    const p = d ? d.path : v.rel;
    const issue: Issue = { severity: "info", rule: "agents-md-unread-variant", message, line: 1 };
    if (d && files.byRel.has(v.rel)) ctx.report(p, issue);
    else ctx.report(p, issue, { kind: "agents-override", lineText: (n) => (d && n >= 1 && n <= d.lines.count ? d.lines.line(n - 1) : "") });
  }
}

/** What to add when the project's own .codex/config.toml makes room for this many bytes, or null when it doesn't. */
async function roomInConfig(files: Files, dir: string, bytes: number): Promise<{ rel: string; max: number; words: string } | null> {
  const { max, maxFrom, wrong } = await codexSettings(files, chainTo(dir));
  if (max === undefined || bytes > max || wrong) return null;
  return { rel: maxFrom!, max, words: `${dp(maxFrom!)} raises the limit to ${fmt(max)} bytes, which is enough, but it counts only for people who trust the project in Codex. For everyone else: ` };
}

async function checkCodexChain(ctx: CheckContext, files: Files, agentsDocs: Doc[]): Promise<void> {
  const budget = VENDOR.codexAgentsMdBytes;
  // Codex files from the root down to (but not including) each folder, shared through a cache.
  const codexChain = new CodexChain(files);
  const above = (dir: string): Promise<Array<{ rel: string; bytes: number }>> => codexChain.above(dir);
  const seen = new Set<string>();
  // Files cut or dropped for the same reason: the same files above them.
  const groups = new Map<string, { names: string; used: number; dropped: boolean; room: string; items: Pending[] }>();
  for (const doc of agentsDocs) {
    if (ctx.deadline.expired) break;
    const dir = dirOf(doc.file.rel);
    if (dir === ".claude" || dir.endsWith("/.claude")) continue; // not a Codex location
    const tooLong = doc.file.buf.length <= budget ? undefined : ctx.results.find((r) => r.path === doc.path)?.issues.find((i) => i.rule === "length" && i.message.includes("project_doc_max_bytes"));
    const own = tooLong ? await roomInConfig(files, dir, doc.file.buf.length) : null;
    if (tooLong && own) Object.assign(tooLong, { severity: "info", message: `${own.words}${tooLong.message}` });
    const mine = await codexFile(files, dir);
    if (!mine || !mine.doc || !mine.bytes || seen.has(mine.rel)) continue;
    seen.add(mine.rel);
    const chain = await above(dir);
    const used = chain.reduce((s, x) => s + x.bytes, 0);
    if (used === 0 || used + mine.bytes <= budget) continue;
    const room = await roomInConfig(files, dir, used + mine.bytes);
    const names = chain.length <= 3 ? chain.map((x) => x.rel).join(", ") : `${chain.slice(0, 2).map((x) => x.rel).join(", ")} and ${chain.length - 2} more`;
    const issue: Issue =
      used >= budget
        ? {
            severity: "warning",
            rule: "codex-chain-over-budget",
            message: `Codex never reads this file when started in this folder or below: the AGENTS.md files above it (${names}) already use ${fmt(used)} bytes of its ${fmt(budget)}-byte (32 KiB) budget, which is shared from the project root down. Shorten those files or raise project_doc_max_bytes`,
            line: 1,
          }
        : {
            severity: "warning",
            rule: "codex-chain-over-budget",
            message: `Codex cuts this file at this line when started in this folder or below: the AGENTS.md files above it (${names}) use ${fmt(used)} of its ${fmt(budget)}-byte (32 KiB) budget, which is shared from the project root down, and this file adds ${fmt(mine.bytes)}. Shorten the chain or raise project_doc_max_bytes`,
            line: lineOfByte(mine.doc.file.buf, budget - used),
          };
    // The line moves with CRLF and with any edit above the cut, so the baseline fingerprint hashes
    // the chain of files instead (path and rule id are hashed anyway).
    if (room) Object.assign(issue, { severity: "info", message: `${room.words}${issue.message}` });
    issue.fingerprintText = `codex chain: ${chain.map((x) => x.rel).join(" > ")}`;
    const d = mine.doc;
    const extra: ExtraFile | undefined = files.byRel.has(mine.rel) ? undefined : { kind: "agents-override", lineText: (n) => (n >= 1 && n <= d.lines.count ? d.lines.line(n - 1) : "") };
    const key = `${room?.words ?? ""}\0${used >= budget ? "dropped" : "cut"}\0${chain.map((x) => x.rel).join("\0")}`;
    const g = groups.get(key) ?? { names, used, dropped: used >= budget, room: room?.words ?? "", items: [] };
    g.items.push({ path: d.path, issue, ...(extra ? { extra } : {}) });
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    emitGroup(ctx, g.items, (others) =>
      g.room + (g.dropped
        ? `Codex never reads this file or ${others} when started in their folders: the AGENTS.md files above them (${g.names}) already use ${fmt(g.used)} bytes of its ${fmt(budget)}-byte (32 KiB) budget, which is shared from the project root down. Shorten those files or raise project_doc_max_bytes`
        : `Codex cuts this file at this line, and also cuts ${others}, when started in their folders: the AGENTS.md files above them (${g.names}) use ${fmt(g.used)} of its ${fmt(budget)}-byte (32 KiB) budget, which is shared from the project root down. Shorten those files or raise project_doc_max_bytes`),
    );
  }
}

/** Whether a's file pulls b's in through an @import (directly or by symlink); then b's rules are part of a on purpose. */
function imports(a: Doc, b: Doc, files: Files): boolean {
  if (a.file.real === b.file.real) return true;
  if (a.kind.kind !== "claude-md" && a.kind.kind !== "gemini-md") return false;
  for (const t of importTargets(a)) {
    const d = files.byRel.get(t);
    if (d && d.file.real === b.file.real) return true;
  }
  return false;
}

function checkPairs(ctx: CheckContext, files: Files, members: Member[], opts: DriftOptions, shadow: ShadowResult): void {
  const groups = new Map<string, Member[]>();
  for (const m of members) {
    const g = groups.get(m.scope) ?? [];
    g.push(m);
    groups.set(m.scope, g);
  }
  const rules = new Map<Doc, Rules>();
  const rulesFor = (d: Doc): Rules => {
    let r = rules.get(d);
    if (!r) {
      r = rulesOf(d);
      rules.set(d, r);
    }
    return r;
  };
  const counts = new Map<string, number>();
  const room = (p: string, rule: string): boolean => {
    const k = `${rule}\0${p}`;
    const n = counts.get(k) ?? 0;
    counts.set(k, n + 1);
    return n < CAPS.maxFindingsPerRule;
  };

  for (const scope of [...groups.keys()].sort()) {
    const g = groups.get(scope)!.sort((a, b) => (a.doc.path < b.doc.path ? -1 : a.doc.path > b.doc.path ? 1 : 0));
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        if (ctx.deadline.expired) return;
        const A = g[i]!;
        const B = g[j]!;
        if (A.doc.file.real === B.doc.file.real) continue; // one file reached through a symlink
        const sameTool = A.tool === B.tool;
        const mirrored = !sameTool && A.full && B.full;
        const mirrorSet = (m: Member): boolean => m.full || m.tool === "cursor";
        if (!sameTool && !(mirrorSet(A) && mirrorSet(B))) continue;
        const ra = rulesFor(A.doc);
        const rb = rulesFor(B.doc);

        // cross-file-contradiction: "do X" in one file, "do not X" in the other.
        const sides: Array<{ mine: Rules["pos"]; theirs: Rules["pos"]; mineOpp: Rules["pos"]; theirsOpp: Rules["pos"] }> = [
          { mine: rb.pos, theirs: ra.neg, mineOpp: rb.neg, theirsOpp: ra.pos },
          { mine: rb.neg, theirs: ra.pos, mineOpp: rb.pos, theirsOpp: ra.neg },
        ];
        for (const side of sides) {
          for (const [core, at] of side.mine) {
            const other = side.theirs.get(core);
            if (!other) continue;
            // A file that already says both is reported by the per-file contradiction rule.
            if (side.mineOpp.has(core) || side.theirsOpp.has(core)) continue;
            if (!room(B.doc.path, "cross-file-contradiction")) continue;
            const who = sameTool ? `${TOOL_LABEL[A.tool]} loads both files, so it gets both instructions` : "Agents that read one file will follow a different rule from agents that read the other";
            ctx.report(B.doc.path, {
              severity: "warning",
              rule: "cross-file-contradiction",
              message: `Contradicts ${dp(A.doc.path)} line ${other.line}: that file says ${quote(other.preview)} and this one says ${quote(at.preview)}. ${who}; keep the one you mean in both`,
              line: at.line,
            });
          }
        }

        // instruction-drift: mirrored files that share most rules but not all. Not for a pair that
        // agents-md-shadowed already reported: Claude never reads that AGENTS.md, which is the
        // bigger problem, and its fix (import AGENTS.md) ends the drift too.
        if (!mirrored || imports(A.doc, B.doc, files) || imports(B.doc, A.doc, files)) continue;
        const pairKey = (x: Member, y: Member): string => `${x.doc.file.rel}\0${y.doc.file.rel}`;
        if (shadow.shadowed.has(pairKey(A, B)) || shadow.shadowed.has(pairKey(B, A))) continue;
        const nearCopy = shadow.nearCopies.has(pairKey(A, B)) || shadow.nearCopies.has(pairKey(B, A));
        let shared = 0;
        for (const k of ra.all.keys()) if (rb.all.has(k)) shared++;
        const union = ra.all.size + rb.all.size - shared;
        if (shared < opts.minShared || union === 0 || shared === union || shared / union < opts.jaccard) continue;
        const pct = Math.round((shared / union) * 100);
        const diffs: Array<{ in: Member; notIn: Member; line: number; preview: string }> = [];
        for (const [k, v] of ra.all) if (!rb.all.has(k)) diffs.push({ in: A, notIn: B, line: v.line, preview: v.preview });
        for (const [k, v] of rb.all) if (!ra.all.has(k)) diffs.push({ in: B, notIn: A, line: v.line, preview: v.preview });
        // One note per file of the pair, on its first differing line, with a count and a few
        // examples: ten near-identical notes for one drifted pair is noise. Several sentences of
        // one paragraph differ together, so lines are counted once.
        const claudeSide = A.tool === "claude" ? A : B.tool === "claude" ? B : null;
        const agentsSide = A.tool === "agents" ? A : B.tool === "agents" ? B : null;
        for (const side of [A, B]) {
          const mine = diffs.filter((d) => d.in === side);
          const lines = new Set<number>();
          const unique = mine.filter((d) => (lines.has(d.line) ? false : (lines.add(d.line), true)));
          if (!unique.length) continue;
          const other = side === A ? B : A;
          const examples = unique.slice(0, Math.min(3, opts.maxPerPair)).map((d) => `line ${d.line} ${quote(d.preview)}`).join("; ");
          const more = unique.length > 3 ? ` and ${fmt(unique.length - 3)} more` : "";
          const n = unique.length === 1 ? "1 line here is" : `${fmt(unique.length)} lines here are`;
          const fix =
            nearCopy && claudeSide && agentsSide
              ? `${dp(claudeSide.doc.path)} is a near-copy of ${dp(agentsSide.doc.path)}: copy what's missing into ${dp(agentsSide.doc.path)}, then replace ${dp(claudeSide.doc.path)} with the line @${path.posix.relative(dirOf(claudeSide.doc.file.rel) || ".", agentsSide.doc.file.rel)} (plus anything only Claude needs), so there is one file to keep up to date`
              : "Copy them across or delete the stale copies, so every agent gets the same instructions";
          ctx.report(side.doc.path, {
            severity: "info",
            rule: "instruction-drift",
            message: `${n} not in ${dp(other.doc.path)}, although the two files mirror each other (${pct}% of their rules match): ${examples}${more}. ${fix}`,
            line: unique[0]!.line,
          });
        }
      }
    }
  }
}

export function driftCheck(opts: DriftOptions = DRIFT_DEFAULTS): ProjectCheck {
  return {
    id: "drift",
    ready: true,
    run: async (ctx) => {
      const files = new Files(ctx.sandbox, ctx.docs);
      const docs: Doc[] = [];
      // A file at the repository root is the repo's own instructions even when a SKILL.md sits next
      // to it: someone who opens the repo in Claude Code gets the root CLAUDE.md (memory docs, read
      // 22 Dec 2026, "When Claude Code reads AGENTS.md"), and nothing there makes a root SKILL.md
      // change that. Four top-1,000 repos (22 Dec 2026) with a root SKILL.md, CLAUDE.md and AGENTS.md
      // got no agents-md-shadowed finding because of it.
      for (const d of ctx.docs) if (!d.file.root.extra && !notProjectInstructions(d.file.rel) && (dirOf(d.file.rel) === "" || !(await files.inSkill(dirOf(d.file.rel))))) docs.push(d);
      const base = (d: Doc): string => d.file.rel.slice(d.file.rel.lastIndexOf("/") + 1);
      const agentsDocs = docs.filter((d) => base(d) === "AGENTS.md");
      const variantDocs = docs.filter((d) => base(d) === "AGENTS.override.md" || base(d) === "AGENTS.local.md" || /(?:^|\/)\.agents\/[^/]+\.md$/i.test(d.file.rel));

      const shadow = await checkShadowed(ctx, files, agentsDocs);

      // Every folder that holds a steering file, and the folders above it.
      const dirs = new Set<string>([""]);
      for (const d of docs) {
        if (ctx.deadline.expired) return;
        for (let dir: string | null = dirOf(d.file.rel); dir !== null && !dirs.has(dir); dir = parentOf(dir)) dirs.add(dir);
      }
      await checkVariants(ctx, files, [...dirs].sort(), docs, variantDocs);
      await checkCodexChain(ctx, files, [...agentsDocs, ...variantDocs.filter((d) => base(d) === "AGENTS.override.md")]);

      // Contradiction and drift compare files with each other: only files of this call.
      const members = docs.map(memberOf).filter((m): m is Member => m !== null);
      if (members.length > 1) checkPairs(ctx, files, members, opts, shadow);
    },
  };
}

export const DRIFT_CHECK: ProjectCheck = driftCheck();
