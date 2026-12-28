// asitis why <file>: does each agent load this file, when, and if not, what is stopping it.
//
// The answer comes from the same plans asitis loads prints: a step says it loads and when, a skipped
// entry says why not. A plan holds only what its model knows about, so a file that is in neither is
// "can't tell", never "no". "No" without a plan entry needs evidence of its own, kept in three places:
// the Claude Code runs below (TESTED in why-items.ts), the source of Codex and Gemini CLI, which build
// the names they look for from a fixed list, and the skill folders in skill-fields.ts.
//
// Checked with Claude Code 2.1.357 (macOS, claude -p, project settings only, the InstructionsLoaded hook
// plus canary words, 28 December 2026). Where that differs from the plan loads prints, why asks for the
// corrected one (LoadContext.retested, listed at the top of claude.ts). Handled here:
// - .claude/rules takes *.md only: .MD, .mdc, .txt and .markdown files don't load;
// - a rule whose paths needs quotes still loads by path, after a second try at the YAML.

import path from "node:path";
import type { Doc } from "../doc.js";
import { dp, esc, pasteable } from "../escape.js";
import { classify, type Kind } from "../kinds.js";
import { patternList } from "./glob.js";
import type { LoadContext } from "./context.js";
import { bringsIn, chainTo, claudeFilesIn, countingFiles, dirOf, join, parentOf, nothingToLoad, scopeOf, within } from "./files.js";
import { countMatches } from "./match.js";
import { DOC } from "./sources.js";
import type { LoadPlan, LoadStep, SkippedFile, ToolId } from "./types.js";
import { itemVerdict, pathsOf, patternWords, skillPath, TESTED } from "./why-items.js";
import { depends, later, no, unknown, yes, type Ground, type Verdict, type WhyReport, type WhyRow } from "./why-types.js";
import { plan } from "./index.js";

export interface Target {
  /** Root-relative POSIX path, spelled as on disk. */
  rel: string;
  /** Real absolute path. */
  real: string;
  /** The parsed file, or null for one asitis doesn't read (code, JSON, .env). */
  doc: Doc | null;
}

const fmt = (x: number): string => x.toLocaleString("en-US");
const place = (dir: string): string => (dir ? dp(dir) : "the project root");
const baseOf = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1);
const START = "when a session starts";
/** Files an agent looks up by exact name, by their lower-case name. */
const BY_NAME: Record<string, string> = { "claude.md": "CLAUDE.md", "claude.local.md": "CLAUDE.local.md", "agents.md": "AGENTS.md", "agents.override.md": "AGENTS.override.md", "gemini.md": "GEMINI.md" };
const AGENT_FOLDER = /(?:^|\/)\.(?:claude|agents|agent|codex|cursor|grok|gemini|copilot|kiro|cline|clinerules|windsurf|devin|opencode)\//;
const GITHUB_AGENT = /(?:^|\/)\.github\/(?:instructions|prompts|agents|chatmodes|skills)\//;
const ITEMS: ReadonlySet<Kind> = new Set<Kind>(["skill", "claude-command", "claude-agent"]);

/** Instruction and rule files Claude Code was run against and didn't load (2.1.357). */
const CLAUDE_NOT: ReadonlySet<Kind> = new Set<Kind>(["gemini-md", "cursor-rule", "cursor-legacy", "grok-rule", "windsurf-rule", "cline-rule", "kiro-steering", "copilot-instructions", "copilot-scoped", "prompt-file", "custom-agent"]);
/** Instruction and rule files that are not in the fixed list of names Codex and Gemini CLI look for. */
const RULE_KINDS: ReadonlySet<Kind> = new Set<Kind>(["claude-md", "agents-md", "gemini-md", "claude-rule", "cursor-rule", "cursor-legacy", "grok-rule", "windsurf-rule", "cline-rule", "kiro-steering", "copilot-instructions", "copilot-scoped"]);

/** The wrong-case spelling of a name agents look up exactly, or null. */
function wantedName(rel: string): string | null {
  const base = baseOf(rel);
  const want = BY_NAME[base.toLowerCase()];
  if (want) return want === base ? null : want;
  return base.toLowerCase() === "skill.md" && base !== "SKILL.md" && skillPath(rel)?.below.length ? "SKILL.md" : null;
}

// ---------------------------------------------------------------- the plan's own entries

const link = / \(symlink to [^\n]*\)$/;

/** Which plan entries are about the target, by path or by the real file behind it. */
function matcher(ctx: LoadContext, t: Target): (shown: string) => boolean {
  const names = new Set([t.rel]);
  for (const d of ctx.docs) if (d.file.real === t.real) names.add(d.path).add(d.file.rel);
  if (t.doc) names.add(t.doc.path);
  names.add(ctx.sandbox.display(t.real));
  return (shown) => names.has(shown) || names.has(shown.replace(link, ""));
}

const ground = (basis: LoadStep["basis"]): Ground => (basis === "canary" ? "tested" : basis);

/** "but only the first 32,768 of its 50,000 bytes". */
function cutWords(s: LoadStep, doc: Doc | null): string {
  if (!s.cut) return "";
  const whole = !doc ? null : s.cut.unit === "bytes" ? doc.file.buf.length : s.cut.unit === "chars" ? doc.text.length : doc.lines.count;
  const unit = s.cut.unit === "chars" ? "characters" : s.cut.unit;
  return `, but only the first ${fmt(s.cut.at)}${whole === null ? "" : ` of its ${fmt(whole)}`} ${unit}`;
}

function fromStep(ctx: LoadContext, p: LoadPlan, s: LoadStep, t: Target): Verdict {
  const v = stepVerdict(ctx, p, s, t);
  return s.via?.length ? { ...v, importer: s.via[s.via.length - 1]!.replace(link, "") } : v;
}

function stepVerdict(ctx: LoadContext, p: LoadPlan, s: LoadStep, t: Target): Verdict {
  const g = ground(s.basis);
  const importer = s.via?.[s.via.length - 1];
  const importedBy = importer ? `imported by ${dp(importer.replace(link, ""))}` : "";
  const shown = s.path.replace(link, "");
  // A link to the file, or the file a link points to: say which path the agent goes through.
  const through = !importer && shown !== t.rel ? `, through ${dp(shown)}, the same file` : "";
  const tail = `${cutWords(s, t.doc)}${importedBy ? `, ${importedBy}` : ""}${through}`;
  if (s.trigger === "launch") {
    if (p.tool === "kiro" && /frontmatter does not parse|inclusion is not/.test(s.note ?? "")) return unknown(esc(s.note!, 200).replace(/, so .*$/, ""));
    if (p.tool === "grok-tui" && baseOf(t.rel) === "CLAUDE.local.md") return depends(`${START}, unless .gitignore covers it, which is the usual setup`, "documented", s.source);
    if (p.tool === "kiro" && !s.counted) return { ...yes(`Kiro loads it, but its docs don't say if that's ${START} or later`, "assumed", s.source) };
    if (t.doc && t.doc.text.trim() === "" && !importer) return yes(`but the file is empty, so there's nothing in it to load`, g, s.source);
    return yes(`${START}${tail}`, g, s.source);
  }
  if (s.trigger === "on-match") {
    const patterns = s.patterns ?? [];
    const m = countMatches(ctx, patterns, [s.scope, scopeOf(t.rel), ...(p.tool === "claude-code" ? [] : [p.cwd])]);
    // "matches nothing" only when every file that could match was listed.
    const matches = s.matches === 0 && !m.complete ? null : (s.matches ?? null);
    const who = p.tool === "claude-code" ? "Claude reads or edits" : "it works with";
    return { ...later(`when ${who} a file matching ${patternWords(patterns)}${s.scope ? ` (inside ${place(s.scope)})` : ""}${through}`, g, s.source), patterns, matches };
  }
  const when = esc(s.when, 300);
  if (s.trigger === "on-read") return later(`${when}${tail}`, g, s.source);
  if (s.trigger === "on-approval") return depends(`${importedBy || "imported"}, from outside the start folder, so only after you allow external imports (claude -p never asks)`, g, s.source);
  // Picked by the agent from its description: it happens by itself. Picked by hand: your choice.
  if (s.trigger === "on-invoke" && /agent decides|agent reads the rule|Kiro decides/.test(s.when)) return later(`${when}${tail}`, g, s.source);
  return depends(`${when}${tail}`, g, s.source);
}

const RANK: Record<Verdict["answer"], number> = { yes: 0, later: 1, depends: 2, unknown: 3, no: 4 };

// ---------------------------------------------------------------- Claude Code and AGENTS.md


/** Whether a CLAUDE.md names this file with an @. Asked once its imports are known not to bring it in, so the @ is in code, an HTML block or brackets. */
function mentions(d: Doc, t: Target): boolean {
  const dir = dirOf(d.file.linkTarget ?? d.file.rel);
  const targets = [t.rel, t.doc?.file.linkTarget ?? t.rel];
  let n = 0;
  for (const m of d.text.matchAll(/@([\w./-]{1,400})/g)) {
    if (++n > 2000) break;
    if (targets.includes(path.posix.normalize(join(dir, m[1]!.replace(/\.+$/, ""))))) return true;
  }
  return false;
}

async function shadowed(ctx: LoadContext, t: Target, by: string, skip: SkippedFile): Promise<Verdict> {
  const doc = await ctx.files.doc(by);
  const how = doc && mentions(doc, t) ? "only names it where imports aren't read (code, HTML or brackets)" : "doesn't import it";
  return no(`${dp(by)} is ${scopeOf(by) === scopeOf(t.rel) ? "here" : "above it"} and ${how}`, ground(skip.basis), skip.source);
}

/**
 * A loaded CLAUDE.md or rule that names this file as **@x.md** or [@x.md](y). Claude Code 2.1.357 follows
 * those, and "@x.md!" (not ~~@x.md~~ or a bare [@x.md]); the import parser lint and loads share doesn't, so it's no "no".
 */
function inMarkup(ctx: LoadContext, p: LoadPlan, t: Target): string | null {
  const targets = [t.rel, t.doc?.file.linkTarget ?? t.rel];
  const loaded = new Set(p.steps.filter((s) => s.kind === "file" || s.kind === "import").map((s) => s.path.replace(link, "")));
  for (const d of ctx.docs) {
    if (!loaded.has(d.file.rel) || d.file.real === t.real) continue;
    let n = 0;
    for (const m of d.text.matchAll(/(?:^|\s)(?:[*_]{1,3}@([\w./-]{1,400})|\[@([\w./-]{1,400})\][([]|@([\w./-]{1,400})(?=[*!?\]]))/gm)) {
      if (++n > 2000) break;
      if (targets.includes(path.posix.normalize(join(dirOf(d.file.linkTarget ?? d.file.rel), (m[1] ?? m[2] ?? m[3])!.replace(/[._]+$/, ""))))) return d.file.rel;
    }
  }
  return null;
}

/** Whether every @ that names this file sits on a line indented like a code block, which the shared import parser doesn't treat as code. */
function onlyIndented(d: Doc, t: Target): boolean {
  const lines = d.text.split("\n").filter((l) => l.includes("@") && l.includes(baseOf(t.rel)));
  return lines.length > 0 && lines.every((l) => /^(?: {4}| {0,3}\t)/.test(l));
}

/** Wrong-case CLAUDE.md beside or above a file Claude Code reads only when there is none. */
async function wrongCaseClaude(ctx: LoadContext, dir: string): Promise<string | null> {
  for (let d: string | null = dir; d !== null; d = parentOf(d)) for (const n of (await ctx.files.list(d))?.keys() ?? []) if (/^claude(?:\.local)?\.md$/i.test(n) && n !== "CLAUDE.md" && n !== "CLAUDE.local.md") return join(d, n);
  return null;
}

async function claudeExtra(ctx: LoadContext, p: LoadPlan, t: Target, kind: Kind, v: Verdict | null): Promise<Verdict | null> {
  const base = baseOf(t.rel);
  if ((kind === "claude-md" || kind === "agents-md") && t.doc && nothingToLoad(t.doc) && v?.answer !== "no") return no(t.doc.text.trim() === "" ? "the file is empty" : "there's nothing in it but frontmatter or HTML comments, which Claude Code strips", "tested", TESTED);
  if (base === "AGENTS.md" && !/(?:^|\/)\.claude\/rules\//.test(t.rel) && v && (v.answer === "yes" || v.answer === "later") && !/imported by|through/.test(v.detail)) {
    const odd = await wrongCaseClaude(ctx, within(p.cwd, scopeOf(t.rel)) ? p.cwd : scopeOf(t.rel));
    if (odd) return depends(`yes on Linux; on a Mac or Windows disk ${dp(odd)} counts as CLAUDE.md and Claude Code reads that instead`, "tested", TESTED);
  }
  if (base === "AGENTS.md" && v && (v.answer === "yes" || v.answer === "later") && !/imported by|through|\.claude\/rules/.test(v.detail + t.rel)) {
    // Any other rule leaves AGENTS.md alone; one with this name counts as a CLAUDE.md (seen at the start folder).
    const rule = ctx.docs.find((d) => /(?:^|\/)\.claude\/rules\/(?:[^\n]*\/)?CLAUDE\.md$/.test(d.file.rel) && within(p.cwd, scopeOf(d.file.rel)) && !nothingToLoad(d));
    if (rule) return v.answer === "yes" ? no(`${dp(rule.file.rel)} counts as a CLAUDE.md, and that switches AGENTS.md off`, "tested", TESTED) : unknown(`${dp(rule.file.rel)} counts as a CLAUDE.md, and asitis hasn't tested what that does to a file in a subfolder`);
  }
  const paths = pathsOf(ctx, t.rel, t.real);
  const inRules = paths.filter((x) => /(?:^|\/)\.claude\/rules\//.test(x));
  if (inRules.length && !inRules.some((x) => x.endsWith(".md")) && !/imported by/.test(v?.detail ?? "")) return no("Claude Code only takes files ending in .md, in lower case, from .claude/rules", "tested", TESTED);
  if (kind === "claude-rule" && t.doc && v?.answer === "yes") {
    const bad = t.doc.frontmatter.problems.find((x) => x.rule === "frontmatter-yaml");
    const raw = bad ? rawPaths(t.doc) : null;
    if (bad && raw !== null) {
      if (!bad.recovered) return unknown("its frontmatter doesn't parse, so asitis can't say whether paths holds it back");
      const patterns = patternList(raw);
      const m = countMatches(ctx, patterns, scopeOf(t.rel));
      return { ...later(`when Claude reads or edits a file matching ${patternWords(patterns)}`, "tested", TESTED), patterns, matches: m.complete ? m.count : m.count || null };
    }
  }
  if (!v && base === "AGENTS.md" && t.doc) {
    for (const c of await claudeFilesIn(ctx.files, scopeOf(t.rel))) {
      if (await bringsIn(ctx.files, c, t.doc)) return no(`${dp(c)} loads instead, and it has the same text`, "documented", DOC.claudeAgentsMd);
    }
  }
  return v;
}

/** The value on a rule's paths line, for frontmatter that doesn't parse; null when there is none. */
function rawPaths(d: Doc): string | null {
  for (let i = 1; i < Math.min(d.lines.count, 200); i++) {
    const l = d.lines.line(i);
    if (/^---\s*$/.test(l)) break;
    const m = /^["']?paths["']?\s*:(.*)$/.exec(l);
    if (m) return m[1]!.trim();
  }
  return null;
}

// ---------------------------------------------------------------- files with no plan entry

async function has(ctx: LoadContext, dir: string, folder: string, file: string): Promise<boolean> {
  for (const d of chainTo(dir)) if (await ctx.files.hasFile(join(d, folder), file)) return true;
  return false;
}

async function byKind(ctx: LoadContext, p: LoadPlan, t: Target, kind: Kind): Promise<Verdict> {
  const D = "documented" as const;
  const base = baseOf(t.rel);
  const plain = kind === "claude-md" || kind === "agents-md" || kind === "gemini-md" || base === "AGENT.md";
  switch (p.tool) {
    case "claude-code":
      if (CLAUDE_NOT.has(kind)) return no("Claude Code doesn't read this kind of file", "tested", TESTED);
      if (kind === "memory-index" || kind === "memory-topic") return no("Claude Code keeps its memory in your home folder (~/.claude/projects) and reads it from there", D, DOC.claudeMemory);
      if (base === "AGENT.md") return no("the name it looks for is AGENTS.md", "tested", TESTED);
      if (/(?:^|\/)\.claude\/output-styles\/[^/]+\.md$/.test(t.rel)) return depends("only when you pick it as your output style", D, "https://code.claude.com/docs/en/output-styles");
      break;
    case "codex":
      if (!RULE_KINDS.has(kind) && !plain) break;
      if (plain && (await has(ctx, p.cwd, ".codex", "config.toml"))) return depends("only if project_doc_fallback_filenames in .codex/config.toml names it; asitis doesn't read that file", D, DOC.codexAgentsMd);
      if (base === "AGENTS.md") break;
      return no("Codex takes its instructions from AGENTS.md files", D, DOC.codexSource);
    case "gemini-cli":
      if ((!RULE_KINDS.has(kind) && !plain && base !== "AGENTS.override.md") || kind === "gemini-md") break;
      if (await has(ctx, p.cwd, ".gemini", "settings.json")) return depends("only if context.fileName in .gemini/settings.json names it; asitis doesn't read that file", D, DOC.geminiMd);
      return no("Gemini CLI reads GEMINI.md, unless its settings name another file", D, DOC.geminiDiscovery);
    case "cursor":
      if (base.toLowerCase().endsWith(".mdc")) return no("it reads .mdc rules from .cursor/rules only", D, DOC.cursorRules);
      break;
    case "copilot":
      if (kind === "prompt-file") return t.rel.startsWith(join(p.cwd, ".github/prompts/")) ? depends("only when you run it from the / menu", D, DOC.vscodeInstructionsRef) : unknown("asitis only knows about prompt files in .github/prompts");
      if (kind === "custom-agent") return depends("only when you pick this agent", D, DOC.vscodeInstructionsRef);
      if (/(?:^|\/)\.github\/instructions\//.test(t.rel) && base.toLowerCase().endsWith(".md")) return no("its name has to end with .instructions.md", D, DOC.githubRepoInstructions);
      break;
    case "windsurf":
    case "cline": {
      if (kind !== (p.tool === "cline" ? "cline-rule" : "windsurf-rule") || !t.doc) break;
      const src = p.tool === "cline" ? DOC.cline : DOC.windsurf;
      const l = t.doc.kind.load;
      if (l === "on-match") return later("when it works with a file matching the rule's pattern", D, src);
      if (l === "on-invocation") return depends("only when it's picked, by its description or by you", D, src);
      break;
    }
    default:
      break;
  }
  return unknown("asitis has no doc or test that answers this");
}

// ---------------------------------------------------------------- one agent, one start folder

async function verdict(ctx: LoadContext, p: LoadPlan, t: Target): Promise<Verdict> {
  const kind = t.doc?.kind.kind ?? classify(t.rel).kind;
  const is = matcher(ctx, t);
  let v: Verdict | null = null;
  for (const s of p.steps) {
    if (s.kind === "listing" || s.kind === "overflow" || s.missingFrom || p.repeats?.has(s) || !is(s.path)) continue;
    const x = fromStep(ctx, p, s, t);
    if (!v || RANK[x.answer] < RANK[v.answer]) v = x;
  }
  // Also read under its own name: no need to say it goes through a link.
  const direct = v && p.steps.find((s) => p.repeats?.has(s) && s.path === t.rel && !s.via);
  if (v && direct) v = { ...v, detail: v.detail.replace(/, through [^\n]*, the same file$/, "") };
  if (p.tool === "claude-code" && v?.importer && (v.answer === "yes" || v.answer === "later")) {
    const by = await ctx.files.doc(v.importer);
    if (by && onlyIndented(by, t)) return { ...unknown(`${dp(v.importer)} names it on an indented line only, and Claude Code reads that as code unless it's part of a list or paragraph`), importer: v.importer };
  }
  // A command or skill that a CLAUDE.md imports loads as text whatever the listing does with it.
  if (v?.answer === "yes") return p.tool === "claude-code" ? (await claudeExtra(ctx, p, t, kind, v))! : v;
  if (t.doc && ITEMS.has(kind)) {
    const x = await itemVerdict(ctx, p.cwd, p, t.rel, t.doc);
    return v && RANK[v.answer] <= RANK[x.answer] ? v : x;
  }
  if (!v) {
    const s = p.skipped.find((x) => is(x.path));
    const by = p.shadowedBy?.get(t.real);
    if (s && by !== undefined) v = await shadowed(ctx, t, by, s);
    else if (s && /could not be read/.test(s.reason)) v = unknown("asitis could not read this file");
    else if (s) v = no(esc(s.reason, 300), ground(s.basis), s.source);
  }
  if (p.tool === "claude-code") v = await claudeExtra(ctx, p, t, kind, v);
  if (p.tool === "claude-code" && (!v || v.answer === "no")) {
    const by = inMarkup(ctx, p, t);
    if (by) return { ...unknown(`${dp(by)} names it with other characters against the @path (bold, a link, ! or ?). Claude Code followed most of those in our runs, so put it on a line of its own to be sure`), importer: by };
  }
  return v ?? (await byKind(ctx, p, t, kind));
}

/** A file whose name an agent looks up exactly, in the wrong case. */
async function wrongCase(ctx: LoadContext, p: LoadPlan, t: Target, want: string): Promise<Verdict> {
  const dir = scopeOf(t.rel);
  const kind = classify(join(dirOf(t.rel), want)).kind;
  const linux = `only on a Mac or Windows disk; on Linux the name has to be ${want}`;
  if (want === "SKILL.md") {
    if (p.tool === "claude-code" && skillPath(t.rel)!.folder === ".claude/skills" && within(p.cwd, skillPath(t.rel)!.holder)) return depends(linux, "tested", TESTED);
    return unknown(`agents look for ${want}, and whether another spelling works depends on the disk`);
  }
  const onPath = within(p.cwd, dir);
  if (p.tool === "claude-code" && (kind === "claude-md" || want === "AGENTS.md")) {
    const real = want === "AGENTS.md" ? await countingFiles(ctx.files, onPath ? p.cwd : dir) : [];
    if (real.length) return no(`${dp(real[0]!)} is there, so Claude Code doesn't look for AGENTS.md`, "documented", DOC.claudeAgentsMd);
    if (onPath) return depends(linux, "tested", TESTED);
    if (within(dir, p.cwd)) return depends(`${linux}. There it loads once Claude reads or edits a file in ${place(dir)}`, "tested", TESTED);
  }
  if ((p.tool === "codex" && want.startsWith("AGENTS")) || (p.tool === "gemini-cli" && want === "GEMINI.md")) {
    if (onPath) return depends(linux, "documented", p.tool === "codex" ? DOC.codexSource : DOC.geminiDiscovery);
    if (p.tool === "codex") return no(within(dir, p.cwd) ? "below the start folder; Codex stops at the folder it starts in" : "it isn't on the path from the project root to the start folder", "documented", DOC.codexAgentsMd);
  }
  const never = await byKind(ctx, p, { ...t, rel: join(dirOf(t.rel), want) }, kind);
  return never.answer === "no" || never.answer === "depends" ? never : unknown(`agents look for ${want}, and whether another spelling works depends on the disk`);
}

type Plans = (from: string, tool: ToolId) => Promise<LoadPlan>;

async function rowsFor(ctx: LoadContext, t: Target, from: string, tools: readonly ToolId[], plans: Plans): Promise<WhyRow[]> {
  const want = wantedName(t.rel);
  const out: WhyRow[] = [];
  for (const tool of tools) {
    const p = await plans(from, tool);
    let v: Verdict;
    if (want) {
      const imported = p.steps.some((s) => s.kind === "import" && matcher(ctx, t)(s.path));
      v = imported ? await verdict(ctx, p, t) : await wrongCase(ctx, p, t, want);
    } else if (looseSkill(t)) {
      const x = await verdict(ctx, p, t);
      v = x.answer === "yes" || x.answer === "later" || x.answer === "depends" ? x : no("a skill has to be a folder with a SKILL.md in it", tool === "claude-code" ? "tested" : "documented", tool === "claude-code" ? TESTED : "https://agentskills.io/specification");
    } else v = await verdict(ctx, p, t);
    out.push({ tool, ...v });
  }
  return out;
}

/** A .md file lying loose in a skills folder, other than one about the folder. */
function looseSkill(t: Target): boolean {
  const p = skillPath(t.rel);
  const base = baseOf(t.rel);
  return !!p && !p.below.length && /\.md$/i.test(base) && base !== "SKILL.md" && !/readme/i.test(base) && base.slice(0, -3) !== base.slice(0, -3).toUpperCase();
}

/** The folder a file belongs to: the one that holds its .claude, .agents or other agent folder, else its own. */
export function ownFolder(rel: string): string {
  const parts = rel.split("/").slice(0, -1);
  const at = parts.findIndex((d) => /^\.(?:claude|agents|agent|codex|cursor|grok|gemini|github|copilot|kiro|cline|clinerules|windsurf|devin|opencode)$/.test(d));
  // .github/AGENTS.md is for .github itself; .claude/CLAUDE.md is for the folder around .claude.
  if (at >= 0 && parts[at] !== ".claude" && BY_NAME[baseOf(rel).toLowerCase()]) return parts.join("/");
  return (at < 0 ? parts : parts.slice(0, at)).join("/");
}

// ---------------------------------------------------------------- what to do about it

const importLine = (fromDir: string, target: string): string => {
  const r = path.posix.relative(fromDir || ".", target);
  return `@${r}`;
};

async function fixFor(ctx: LoadContext, t: Target, from: string, rows: readonly WhyRow[], p: LoadPlan | null): Promise<string | undefined> {
  const renameWords = (to: string, verb = "rename it"): string => (pasteable(t.rel) && pasteable(to) ? `${verb}: git mv ${t.rel} ${to}` : `${verb} to ${dp(to)} with git mv`);
  const exists = async (rel: string): Promise<boolean> => ctx.files.hasEntry(dirOf(rel), baseOf(rel));
  const claude = rows.find((r) => r.tool === "claude-code");
  const want = wantedName(t.rel);
  if (want) return renameWords(join(dirOf(t.rel), want));
  if (looseSkill(t)) {
    const to = join(t.rel.slice(0, -3), "SKILL.md");
    return (await exists(t.rel.slice(0, -3))) ? undefined : `move it to ${dp(to)}, with a name and a description in its frontmatter`;
  }
  const by = p?.shadowedBy?.get(t.real);
  if (claude?.importer && claude.answer === "unknown" && pasteable(t.rel)) return `put ${importLine(dirOf(claude.importer), t.rel)} on a line of its own in ${dp(claude.importer)}`;
  if (claude?.answer === "no" && by !== undefined && t.doc) {
    const counting = await countingFiles(ctx.files, within(from, scopeOf(t.rel)) ? from : scopeOf(t.rel));
    const here: Doc[] = [];
    for (const c of counting) if (scopeOf(c) === scopeOf(t.rel)) { const d = await ctx.files.doc(c); if (d) here.push(d); }
    const target = t.doc.file.linkTarget ?? t.rel;
    // From a folder below the file, an import of it counts as external and waits for an approval.
    if (!within(scopeOf(t.rel), from)) return undefined;
    if (here.length) {
      const d = here[0]!;
      const file = d.file.linkTarget ?? d.file.rel;
      const line = importLine(dirOf(file), target);
      if (!/^@[A-Za-z0-9._/+-]+$/.test(line)) return `import it from ${dp(file)}, on a line of its own`;
      return mentions(d, t) ? `put ${line} on a line of its own in ${dp(file)}, outside code and comments` : `add the line ${line} to ${dp(file)}`;
    }
    const beside = join(scopeOf(t.rel), "CLAUDE.md");
    if (dirOf(t.rel) === scopeOf(t.rel)) return `add ${dp(beside)} with the line @AGENTS.md`;
    return undefined;
  }
  const k = t.doc?.kind.kind ?? classify(t.rel).kind;
  const inRules = /(?:^|\/)\.claude\/rules\/(?:[^\n]*\/)?[^/]+$/.test(t.rel);
  if (inRules && claude?.answer === "no" && /\.(?:md|mdc|markdown|txt)$/i.test(t.rel) && !t.rel.endsWith(".md")) {
    const to = t.rel.replace(/\.[a-z]+$/i, ".md");
    return t.rel.toLowerCase() !== to.toLowerCase() && (await exists(to)) ? undefined : renameWords(to);
  }
  if ((k === "claude-command" || k === "claude-agent") && !t.rel.endsWith(".md")) return renameWords(t.rel.replace(/\.md$/i, ".md"));
  if (/^(?:[^\n]*\/)?\.github\/instructions\//.test(t.rel) && /\.md$/i.test(t.rel) && k === "markdown") {
    const to = `${t.rel.slice(0, -3)}.instructions.md`;
    return (await exists(to)) ? undefined : `${renameWords(to)}, and give it an applyTo pattern`;
  }
  if (k === "claude-agent" && claude?.answer === "no" && /has no /.test(claude.detail)) return "give it a name and a description in the frontmatter at the top";
  if (k !== "skill" || !t.doc) return undefined;
  const sp = skillPath(t.rel);
  const folder = dirOf(t.rel);
  const name = baseOf(folder);
  if (sp && sp.folder === ".claude/skills" && sp.below.length > 1 && claude?.answer === "no") {
    const to = join(join(sp.holder, ".claude/skills"), name);
    return (await exists(to)) ? undefined : `move the folder ${dp(folder)} to ${dp(to)}`;
  }
  const missing = rows.filter((r) => r.answer === "no" && /no description|needs a name and a description|no frontmatter/.test(r.detail));
  if (missing.length) return "give it a name and a description in frontmatter that starts on line 1";
  if (sp && sp.below.length === 1 && rows.some((r) => r.answer === "no")) {
    const twin = sp.folder === ".agents/skills" && claude?.answer === "no" ? ".claude/skills" : sp.folder === ".claude/skills" && rows.some((r) => r.tool === "codex" && /only$/.test(r.detail)) ? ".agents/skills" : null;
    const to = twin ? join(join(sp.holder, twin), name) : "";
    if (twin && !(await exists(to))) return `for ${twin === ".claude/skills" ? "Claude Code" : "Codex"}, link or copy the folder to ${dp(to)}`;
  }
  return undefined;
}

// ---------------------------------------------------------------- the report

/** Whether agents have any reason to look at this path by themselves. */
function agentFile(t: Target, kind: Kind): boolean {
  const base = baseOf(t.rel);
  if (kind !== "markdown") return true;
  if (wantedName(t.rel) || looseSkill(t) || /^(?:AGENT\.md|Agents\.md|Claude\.md|AGENTS\.(?:override|local)\.md)$/.test(base)) return true;
  if (/(?:^|\/)\.claude\/rules\//.test(t.rel)) return true;
  if (skillPath(t.rel)) return false;
  return /\.(?:md|mdc|markdown)$/i.test(base) && (AGENT_FOLDER.test(t.rel) || GITHUB_AGENT.test(t.rel));
}

/** The skill a file is part of: the nearest folder at or above it with a SKILL.md. */
async function skillAbove(ctx: LoadContext, rel: string): Promise<string | null> {
  if (baseOf(rel) === "SKILL.md") return null;
  for (let d: string | null = dirOf(rel); d; d = parentOf(d)) if (await ctx.files.hasFile(d, "SKILL.md")) return d;
  return null;
}

/** Frontmatter problems, in the linter's words, for the kinds whose fields decide when they load. */
function problemsOf(t: Target): string[] {
  if (!t.doc || t.doc.kind.kind === "markdown") return [];
  return t.doc.frontmatter.problems.slice(0, 2).map((p) => `line ${p.line}: ${esc(p.message, 400)}`);
}

/**
 * The path agents reach a file through, when its own path is no place they look: team/deploy.md with
 * .claude/skills/deploy/SKILL.md a link to it. Null when its own path will do.
 */
function reachedAs(ctx: LoadContext, t: Target): Target | null {
  if (t.doc && t.doc.kind.kind !== "markdown") return null;
  const d = ctx.docs.find((x) => x.file.real === t.real && x.file.rel !== t.rel && x.file.root === ctx.sandbox.primary && x.kind.kind !== "markdown");
  return d ? { rel: d.file.rel, real: t.real, doc: d } : null;
}

export async function why(given: LoadContext, asked: Target, from: string, tools: readonly ToolId[]): Promise<WhyReport> {
  const ctx: LoadContext = { ...given, retested: true };
  const as = reachedAs(ctx, asked);
  const t = as ?? asked;
  const kind = t.doc?.kind.kind ?? classify(t.rel).kind;
  const itself = agentFile(t, kind);
  const known = new Map<string, Promise<LoadPlan>>();
  const plans: Plans = (dir, tool) => {
    const key = `${tool}\0${dir}`;
    let p = known.get(key);
    if (!p) known.set(key, (p = plan(ctx, dir, tool)));
    return p;
  };
  const all = await rowsFor(ctx, t, from, tools, plans);
  const loadsAs = (r: WhyRow): boolean => r.answer === "yes" || r.answer === "later" || r.answer === "depends";
  const rows = itself ? all : all.filter((r) => loadsAs(r) || r.importer);
  const report: WhyReport = { file: asked.rel, from, rows, problems: problemsOf(t), notes: [] };

  if (!itself) {
    const skill = await skillAbove(ctx, t.rel);
    const start = `${dp(t.rel)} isn't a file agents load by themselves`;
    report.headline = rows.length ? `${start}, but ${dp(rows.find((r) => r.importer)?.importer ?? "another file")} ${rows.some(loadsAs) ? "imports" : "names"} it.` : skill ? `${start}. It's part of the skill in ${dp(skill)}, and an agent opens it when that skill tells it to.` : `${start}, and nothing they load imports it.`;
  }
  if (as) report.headline = `Agents reach ${dp(asked.rel)} through ${dp(as.rel)}, a link to it.`;
  const dead = rows.filter((r) => r.matches === 0);
  if (dead.length && rows.every((r) => r.matches === 0 || !loadsAs(r))) {
    const pats = dead[0]!.patterns ?? [];
    report.headline = `No file matches ${patternWords(pats)} right now, so it never loads.`;
  }

  const own = ownFolder(t.rel);
  // A link to a folder further up (a loop) is the start folder again.
  const realDir = async (d: string): Promise<string | null> => ctx.sandbox.resolveReal(ctx.files.abs(d)).then((x) => x.real, () => null);
  if (own !== from && (await ctx.files.list(own)) !== null && (await realDir(own)) !== (await realDir(from))) {
    const there = await rowsFor(ctx, t, own, tools, plans);
    const changed = there.filter((r) => {
      const was = all.find((x) => x.tool === r.tool)!;
      return was.answer !== r.answer && (itself || loadsAs(r));
    });
    if (changed.length) report.own = { from: own, rows: changed };
  }
  const claudePlan = tools.includes("claude-code") ? await plans(from, "claude-code") : null;
  if (itself) {
    const fix = await fixFor(ctx, t, from, rows, claudePlan);
    if (fix) report.fix = fix;
  }
  return report;
}

/** Tools worth a line for this file: the ones asked for, or the defaults plus the tool the file is written for. */
export function toolsFor(defaults: readonly ToolId[], rel: string): ToolId[] {
  const k = classify(rel).kind;
  const extra: ToolId[] = [];
  if (k === "windsurf-rule") extra.push("windsurf");
  if (k === "cline-rule") extra.push("cline");
  if (k === "kiro-steering" || /(?:^|\/)\.kiro\//.test(rel)) extra.push("kiro");
  if (k === "grok-rule" || /(?:^|\/)\.grok\//.test(rel) || /^(?:AGENT|Agents|Claude)\.md$/.test(baseOf(rel))) extra.push("grok-tui");
  return [...defaults, ...extra.filter((x) => !defaults.includes(x))];
}
