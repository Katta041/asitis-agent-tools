// asitis why <file>: does each agent load this file, when, and if not, what is stopping it.
//
// The answer comes from the same plans asitis loads prints: a step says it loads and when, a skipped
// entry says why not. A plan holds only what its model knows about, so a file that is in neither is
// "can't tell", never "no". "No" without a plan entry needs evidence of its own, kept in three places:
// the Claude Code runs below (TESTED in why-items.ts), the source of Codex and Gemini CLI, which build
// the names they look for from a fixed list, and the skill folders in skill-fields.ts.
//
// Checked with Claude Code 2.1.357 (macOS, claude -p, project settings only, the InstructionsLoaded hook
// plus canary words, 28 December 2026). What bears on loads and budget too is in the plan (the list at the
// top of claude.ts). Handled here:
// - .claude/rules takes *.md only: .MD, .mdc, .txt and .markdown files don't load;
// - a rule whose paths needs quotes still loads by path, after a second try at the YAML.

import path from "node:path";
import type { Doc } from "../doc.js";
import { dp, esc, pasteable } from "../escape.js";
import { classify, type Kind } from "../kinds.js";
import type { LoadContext } from "./context.js";
import { bringsIn, claudeOf, namedInRules, claudeFilesIn, countingFiles, countingRules, dirOf, gitAbove, hangsOn, join, parentOf, PUNCTUATION_SINCE, nothingToLoad, nothingWords, NAME_REFUSED, scopeOf, stripBlockComments, within } from "./files.js";
import { codexRoot } from "./codex-chain.js";
import { codexOffPath } from "./codex.js";
import { COPILOT_LIST, COPILOT_UNSURE } from "./copilot.js";
import { GEMINI_TRUST } from "./gemini.js";
import { HELD_UNSEEN, LINKED_OUTSIDE, RULE_ENDING, UNOPENED } from "./claude.js";
import { countMatches } from "./match.js";
import { ifImported, unreadBy, unreadNames } from "./unread.js";
import { loadsByImport } from "../lint.js";
import { DOC } from "./sources.js";
import type { LoadPlan, LoadStep, SkippedFile, ToolId, UnreadImport } from "./types.js";
import { copilotAgent, geminiCommand, itemVerdict, ONLY_READS, pathsOf, patternWords, claudePathsVerdict, CODEX_RAN, skillPath, TESTED } from "./why-items.js";
import { depends, later, no, unknown, yes, type Ground, type Verdict, type WhyReport, type WhyRow } from "./why-types.js";
import { plan } from "./index.js";
import { isRule } from "./rule-imports.js";
import { linkSkill, notYours, whyNotMove, type SkillFix } from "./why-fix-skill.js";
import { lineContainment } from "../checks/drift.js";
import { gitignored } from "../refs.js";
import { rootOnly } from "./glob.js";
import { CURSOR_ROOT_ONLY } from "./cursor.js";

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
/** Settings, hooks, MCP lists, commands and agents that aren't markdown. */
const AGENT_CONFIG = /(?:^|\/)(?:\.(?:claude|claude-plugin|codex|cursor|grok|gemini|copilot|kiro|cline|windsurf|devin|opencode|agents)\/(?:[^\n]*\/)?[^/\n]+|\.vscode\/mcp\.json|\.github\/(?:mcp\.json|hooks\/[^\n]+)|\.mcp\.json|opencode\.jsonc?|gemini-extension\.json)$/i;
const ITEMS: ReadonlySet<Kind> = new Set<Kind>(["skill", "claude-command", "claude-agent"]);

/** Instruction and rule files Claude Code was run against and didn't load (2.1.357). */
const CLAUDE_NOT: ReadonlySet<Kind> = new Set<Kind>(["gemini-md", "cursor-rule", "cursor-legacy", "grok-rule", "windsurf-rule", "cline-rule", "kiro-steering", "copilot-instructions", "copilot-scoped", "prompt-file", "custom-agent"]);
/** Copilot's own files that no other agent's source names. */
const GITHUB_KINDS: ReadonlySet<Kind> = new Set<Kind>(["prompt-file", "custom-agent"]);
/** Other tools' rule files, which aren't among the locations Copilot's docs list. */
const COPILOT_NOT: ReadonlySet<Kind> = new Set<Kind>(["cursor-rule", "cursor-legacy", "grok-rule", "windsurf-rule", "cline-rule", "kiro-steering", "agents-override"]);
/** Instruction and rule files that are not in the fixed list of names Codex and Gemini CLI look for. */
const RULE_KINDS: ReadonlySet<Kind> = new Set<Kind>(["claude-md", "agents-md", "gemini-md", "claude-rule", "cursor-rule", "cursor-legacy", "grok-rule", "windsurf-rule", "cline-rule", "kiro-steering", "copilot-instructions", "copilot-scoped"]);

/** Whether an agent looks at this path whatever is behind it: an instruction file by its name, or a Claude Code rule. */
const looked = (rel: string): boolean => BY_NAME[baseOf(rel).toLowerCase()] === baseOf(rel) || isRule(rel);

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
  const x = stepVerdict(ctx, p, s, t);
  // Copilot: the step is the CLI's answer, and this is what the docs of its other products say instead.
  const e = s.otherSurfaces?.[0];
  const v: Verdict = e ? { ...x, other: { surfaces: e.surfaces, answer: e.answer, detail: e.answer === "later" ? `when it works with a file matching ${patternWords(s.patterns ?? [])}; ${e.detail}` : e.answer === "not-now" ? `no file matches there; ${e.detail}` : e.detail, basis: ground(e.basis), source: e.source, ...(e.matches !== undefined ? { matches: e.matches } : {}) } } : x;
  return s.via?.length ? { ...v, importer: s.via[s.via.length - 1]!.replace(link, "") } : v;
}

function stepVerdict(ctx: LoadContext, p: LoadPlan, s: LoadStep, t: Target): Verdict {
  const g = ground(s.basis);
  const importer = s.via?.[s.via.length - 1];
  const since = s.kind === "import" && s.note?.includes(PUNCTUATION_SINCE) ? ` (${s.note.slice(s.note.indexOf(PUNCTUATION_SINCE))})` : "";
  const importedBy = importer ? `imported by ${dp(importer.replace(link, ""))}${since}` : "";
  const shown = s.path.replace(link, "");
  // A link to the file, or the file a link points to: say which path the agent goes through.
  const through = !importer && shown !== t.rel ? `, through ${dp(shown)}, the same file` : "";
  const held = s.note?.includes(HELD_UNSEEN) ? `; ${HELD_UNSEEN}` : "";
  const tail = `${cutWords(s, t.doc)}${importedBy ? `, ${importedBy}` : ""}${through}${held}`;
  if (s.trigger === "launch") {
    if (p.tool === "kiro" && /frontmatter does not parse|inclusion is not/.test(s.note ?? "")) return unknown(esc(s.note!, 200).replace(/, so .*$/, ""));
    if (p.tool === "grok-tui" && baseOf(t.rel) === "CLAUDE.local.md") return depends(`${START}, unless .gitignore covers it, which is the usual setup`, "documented", s.source);
    if (p.tool === "kiro" && !s.counted) return { ...yes(`Kiro loads it, but its docs don't say if that's ${START} or later`, "assumed", s.source) };
    if (t.doc && t.doc.text.trim() === "" && !importer) return yes(`but the file is empty, so there's nothing in it to load`, g, s.source);
    if (p.tool === "copilot" && s.note?.startsWith(COPILOT_UNSURE)) return unknown(s.note.slice(COPILOT_UNSURE.length));
    if (s.trusted) return yes(`${START}${tail}; ${s.trusted}`, g, s.source);
    return yes(`${START}${tail}${p.tool === "gemini-cli" ? `, ${GEMINI_TRUST}` : ""}`, g, s.source);
  }
  if (s.trigger === "on-match") {
    const patterns = s.patterns ?? [];
    if (p.tool === "claude-code") return { ...claudePathsVerdict(ctx, patterns, s.scope, p.cwd, g, s.source, importedBy ? `, ${importedBy}` : through) };
    // Copilot's count is the CLI's own reading (copilot.ts), already left open when a skipped folder could hold a match.
    if (p.tool === "copilot") return { ...later(`when it views a file${s.when.startsWith("when the agent views a file in ") ? ` in ${place(s.scope)}` : ""} matching ${patternWords(patterns)}${through}`, g, s.source), patterns, matches: s.matches ?? null };
    const m = countMatches(ctx, patterns, [s.scope, scopeOf(t.rel), p.cwd], p.tool === "cursor" ? "root" : "any");
    // "matches nothing" only when every file that could match was listed.
    const matches = s.matches === 0 && !m.complete ? null : (s.matches ?? null);
    return { ...later(`when it works with a file matching ${patternWords(patterns)}${p.tool === "cursor" && patterns.some(rootOnly) ? ` (${patterns.every(rootOnly) ? "" : "without a slash, "}${CURSOR_ROOT_ONLY})` : ""}${s.scope ? ` (inside ${place(s.scope)})` : ""}${through}`, g, s.source), patterns, matches };
  }
  const when = esc(s.when, 300);
  if (s.trigger === "on-read") return later(`${when}${tail}`, g, s.source);
  if (s.trigger === "on-approval") return depends(`${importedBy || "imported"}, from outside the start folder, so only after you allow external imports (claude -p never asks)`, g, s.source);
  // Picked by the agent from its description: it happens by itself. Picked by hand: your choice.
  if (s.trigger === "on-invoke" && /agent decides|agent reads the rule|Kiro decides/.test(s.when)) return later(`${when}${tail}`, g, s.source);
  return depends(`${when}${tail}`, g, s.source);
}

const RANK: Record<Verdict["answer"], number> = { yes: 0, later: 1, "not-now": 2, depends: 3, unknown: 4, no: 5 };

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

/** Whether two files sit in one folder, with .claude counted as the folder around it. */
const beside = (a: string, b: string): boolean => dirOf(a).replace(/(?:^|\/)\.claude$/, "") === dirOf(b).replace(/(?:^|\/)\.claude$/, "");

async function shadowed(ctx: LoadContext, p: LoadPlan, t: Target, by: string, skip: SkippedFile): Promise<Verdict> {
  const own = scopeOf(t.rel);
  const counting = within(p.cwd, own) ? await countingFiles(ctx.files, p.cwd) : [...(await claudeFilesIn(ctx.files, own)), ...(await countingFiles(ctx.files, p.cwd))];
  const hangs = await hangsOn(ctx.files, [...counting, ...countingRules(ctx.docs, p.cwd)]);
  if (hangs) return depends(`Claude Code skips it ${hangs.unless}`, "tested", TESTED);
  const doc = await ctx.files.doc(by);
  const how = doc && mentions(doc, t) ? "only names it where imports aren't read (code, HTML or brackets)" : "doesn't import it";
  return no(`${dp(by)} is ${beside(by, t.rel) ? "here" : "above it"} and ${how}`, ground(skip.basis), skip.source);
}

/** Wrong-case CLAUDE.md beside or above a file Claude Code reads only when there is none. */
async function wrongCaseClaude(ctx: LoadContext, dir: string): Promise<string | null> {
  for (let d: string | null = dir; d !== null; d = parentOf(d)) for (const n of (await ctx.files.list(d))?.keys() ?? []) if (/^claude(?:\.local)?\.md$/i.test(n) && n !== "CLAUDE.md" && n !== "CLAUDE.local.md") {
    // With nothing in it, it switches nothing off, on any disk.
    const doc = await ctx.files.doc(join(d, n));
    if (!doc || !nothingToLoad(doc)) return join(d, n);
  }
  return null;
}

/** A .claude folder here or above that's a link out of the root. A CLAUDE.md in there counts, and asitis can't see it. */
async function linkedClaudeFolder(ctx: LoadContext, dir: string): Promise<string | null> {
  for (let d: string | null = dir; d !== null; d = parentOf(d)) if ((await ctx.files.unopened(join(d, ".claude"))) !== null) return join(d, ".claude");
  return null;
}

/** An instruction file Claude Code loads in this session and asitis doesn't open: what it imports is unknown. */
async function unopenedLoaded(ctx: LoadContext, p: LoadPlan): Promise<{ rel: string; to: string } | null> {
  for (const s of p.steps) {
    if (s.kind !== "missing" || !s.note?.includes(UNOPENED)) continue;
    const to = await ctx.files.unopened(s.path);
    if (to !== null) return { rel: s.path, to };
  }
  return null;
}

/** What loads and could import more than asitis sees: a link it doesn't open, or a file like r.txt that one it read imports. */
async function couldImport(ctx: LoadContext, p: LoadPlan): Promise<Could | null> {
  if (p.tool === "gemini-cli") return linkOrImport(null, p.unread ?? []) ?? geminiLink(p);
  const u = await unopenedLoaded(ctx, p);
  return linkOrImport(u, p.unread ?? []);
}

type Could = { names: string; imports: string; because: string; link?: string; waits?: boolean };
function linkOrImport(u: { rel: string; to: string } | null, us: readonly UnreadImport[]): Could | null {
  if (u) return { names: dp(u.rel), imports: `${dp(u.rel)} imports it`, because: `a link to ${u.to}, and asitis doesn't open it`, link: u.rel };
  return us.length ? { names: unreadNames(us), imports: ifImported(us, "it"), because: unreadBy(us), waits: us.every((x) => x.waits) } : null;
}

/** A GEMINI.md, or another file its settings name, that Gemini CLI loads and asitis doesn't open. */
function geminiLink(p: LoadPlan): Could | null {
  const s = p.steps.find((x) => x.kind === "missing" && x.note?.includes(UNOPENED));
  return s ? { names: dp(s.path), imports: `${dp(s.path)} imports it`, because: `${s.note!.split(". Gemini CLI")[0]}, and asitis doesn't open it`, link: s.path } : null;
}

/** Turns "nothing loads it" into "depends" when a file asitis doesn't open could import it. */
async function orImported(ctx: LoadContext, p: LoadPlan, t: Target, v: Verdict): Promise<Verdict> {
  const gemini = p.tool === "gemini-cli";
  if ((p.tool !== "claude-code" && !gemini) || v.importer || (v.answer !== "no" && v.answer !== "unknown") || (!gemini && t.doc && nothingToLoad(t.doc))) return v;
  // No import brings a .mdc or .mdx file into Claude Code by its own name.
  if (!gemini && !loadsByImport(baseOf(t.rel))) return v;
  const u = await couldImport(ctx, p);
  if (!u || (u.link !== undefined && (await ctx.files.real(u.link)) === t.real)) return v;
  return { ...depends(`only if ${u.imports}${u.waits ? " and you allow external imports" : ""}. ${u.link !== undefined ? "That's " : ""}${u.because}. Without an import, ${v.answer === "no" ? `it's a no: ${v.detail}` : `${v.detail}`}`, "tested", gemini ? DOC.geminiMemport : TESTED), maybe: true };
}

async function claudeExtra(ctx: LoadContext, p: LoadPlan, t: Target, kind: Kind, v: Verdict | null): Promise<Verdict | null> {
  const base = baseOf(t.rel);
  if (!ITEMS.has(kind) && t.doc && nothingToLoad(t.doc) && v?.answer !== "no") return { ...no(nothingWords(t.doc), "tested", TESTED), ...(v?.importer ? { importer: v.importer } : {}) };
  if (base === "AGENTS.md" && !/(?:^|\/)\.claude\/rules\//.test(t.rel) && v && (v.answer === "yes" || v.answer === "later") && !/imported by|through/.test(v.detail)) {
    const odd = await wrongCaseClaude(ctx, within(p.cwd, scopeOf(t.rel)) ? p.cwd : scopeOf(t.rel));
    const folder = await linkedClaudeFolder(ctx, within(p.cwd, scopeOf(t.rel)) ? p.cwd : scopeOf(t.rel));
    if (folder) return depends(`${v.detail}, unless ${dp(folder)}, a link out of the project folder, holds a CLAUDE.md`, "tested", TESTED);
    if (odd) return depends(`yes on Linux; on a Mac or Windows disk ${dp(odd)} counts as CLAUDE.md and Claude Code reads that instead`, "tested", TESTED);
  }
  const paths = pathsOf(ctx, t.rel, t.real);
  const inRules = paths.filter((x) => /(?:^|\/)\.claude\/rules\//.test(x));
  if (inRules.length && !inRules.some((x) => x.endsWith(".md")) && !/imported by|, through /.test(v?.detail ?? "")) return no(RULE_ENDING, "tested", TESTED);
  if (inRules.length && t.doc && v?.answer === "yes") {
    const { how } = claudeOf(t.doc);
    if (how === "unsure") return unknown("its frontmatter isn't valid YAML, and asitis can't say whether Claude Code reads paths from it");
    if (how === "failed" && !v.importer) return { ...v, detail: `${v.detail}; its frontmatter can't be read, so any paths in it don't hold it back` };
  }
  if (inRules.length && v?.answer === "no" && v.detail.includes(LINKED_OUTSIDE)) return depends(`${v.detail}. That was in claude -p, which never asks to allow external imports; asitis doesn't know if saying yes lets it in`, "tested", TESTED);
  const by = p.shadowedBy?.get(t.real);
  if (v?.answer === "no" && by !== undefined && namedInRules(by)) {
    const doc = await ctx.files.doc(by);
    if (doc && claudeOf(doc).how === "unsure") return unknown(`${dp(by)} replaces it if it loads at the start, and asitis can't say whether Claude Code reads paths from its frontmatter`);
  }
  if (!v && t.doc) {
    // An import from claude.md or Agents.md: on a Mac or Windows disk that's the real name, on Linux nothing reads it.
    for (const rel of (ctx.names ?? []).filter((n) => /(?:^|\/)(?:claude(?:\.local)?|agents)\.md$/i.test(n) && !/^(?:CLAUDE(?:\.local)?|AGENTS)\.md$/.test(baseOf(n))).slice(0, 20)) {
      const agents = /agents\.md$/i.test(rel);
      if (agents && ((await countingFiles(ctx.files, within(p.cwd, scopeOf(rel)) ? p.cwd : scopeOf(rel))).length || /(?:^|\/)\.claude\/agents\.md$/i.test(rel))) continue;
      const dir = scopeOf(rel);
      const d = within(p.cwd, dir) || within(dir, p.cwd) ? await ctx.files.doc(rel) : null;
      if (!d || d.file.real === t.real || d.text.trim() === t.doc.text.trim()) continue;
      if (await bringsIn(ctx.files, rel, t.doc)) return { ...depends(`imported by ${dp(rel)}, which counts as ${agents ? "AGENTS.md" : "CLAUDE.md"} only on a Mac or Windows disk`, "tested", TESTED), importer: rel };
    }
  }
  if (!v && base === "AGENTS.md" && t.doc) {
    for (const c of await claudeFilesIn(ctx.files, scopeOf(t.rel))) {
      if (await bringsIn(ctx.files, c, t.doc)) return no(`${dp(c)} loads instead, and it has the same text`, "documented", DOC.claudeAgentsMd);
    }
  }
  return v;
}

// ---------------------------------------------------------------- files with no plan entry

/** Whether a folder from the root down to dir holds this file. */
async function onChain(ctx: LoadContext, dir: string, folder: string, file: string): Promise<boolean> {
  for (let d: string | null = dir; d !== null; d = parentOf(d)) if (await ctx.files.hasFile(join(d, folder), file)) return true;
  return false;
}

async function byKind(ctx: LoadContext, p: LoadPlan, t: Target, own: Kind): Promise<Verdict> {
  // Below the root it's plain markdown to lint, and only Copilot's here.
  const kind: Kind = /\/\.github\/copilot-instructions\.md$/.test(t.rel) ? "copilot-instructions" : own;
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
      if (GITHUB_KINDS.has(kind)) return ONLY_READS.codex!;
      if (!RULE_KINDS.has(kind) && !plain) break;
      if (plain && p.configUnread !== undefined) return depends(`only if project_doc_fallback_filenames in ${dp(p.configUnread)} names it and you trust the project; asitis couldn't read that file`, "tested", CODEX_RAN);
      if (base === "AGENTS.md") break;
      // 0.5.1 said "depends" whenever the project had a config. asitis reads that one now, and not the one in your home folder.
      if (plain && within(p.cwd, dirOf(t.rel)) && (await onChain(ctx, p.cwd, ".codex", "config.toml"))) return depends("only if project_doc_fallback_filenames in your own ~/.codex/config.toml names it; the project's .codex/config.toml doesn't, and asitis doesn't read your home folder", "tested", CODEX_RAN);
      return no("Codex takes its instructions from AGENTS.md files", D, DOC.codexSource);
    case "gemini-cli":
      {
        // A link to .rules, or a name from context.fileName that isn't markdown: it loads, unopened.
        const s = p.steps.find((x) => x.path === t.rel && x.note?.includes(UNOPENED));
        if (s) return (s.trigger === "launch" ? yes : later)(`${s.trigger === "launch" ? `${START}, ${GEMINI_TRUST}` : esc(s.when, 300)}; it's ${esc(s.note!.split(". Gemini CLI")[0]!, 200)}, so asitis can't say what's in it`, ground(s.basis), s.source);
      }
      if (/^[^/]+\.md$/.test(t.rel.slice(join(p.cwd, ".gemini/agents/").length)) && t.rel.startsWith(join(p.cwd, ".gemini/agents/"))) return depends("its description, and only after you acknowledge the agent", "tested", DOC.geminiConfig);
      if (GITHUB_KINDS.has(kind)) return ONLY_READS["gemini-cli"]!;
      if (/(?:^|\/)\.gemini\/commands\//.test(t.rel)) return no("Gemini CLI reads only .toml files there", D, DOC.geminiCommands);
      if ((!RULE_KINDS.has(kind) && !plain && base !== "AGENTS.override.md") || kind === "gemini-md") break;
      if (p.namesUnknown !== undefined) return depends(`only if context.fileName names it. ${p.namesUnknown}`, D, DOC.geminiMd);
      if (await ctx.files.hasFile(join(p.cwd, ".gemini"), "settings.json")) return depends(`only if context.fileName in your own ~/.gemini/settings.json names it; ${dp(join(p.cwd, ".gemini/settings.json"))} doesn't, and asitis doesn't read your home folder`, "tested", DOC.geminiMd);
      return no("Gemini CLI reads GEMINI.md, unless its settings name another file", D, DOC.geminiDiscovery);
    case "cursor":
      if (base.toLowerCase().endsWith(".mdc")) return no("it reads .mdc rules from .cursor/rules only", D, DOC.cursorRules);
      break;
    case "copilot":
      if (kind === "prompt-file") return t.rel.startsWith(join(p.cwd, ".github/prompts/")) ? depends("only when you run it from the / menu in VS Code's older Local harness; the Copilot harness doesn't run prompt files", D, DOC.vscodePromptFiles) : unknown("asitis only knows about prompt files in .github/prompts");
      if (kind === "custom-agent" && t.doc) return copilotAgent(ctx, p.cwd, t.rel, t.doc);
      if (COPILOT_NOT.has(kind) || base === "AGENTS.override.md") return no(`its docs list ${COPILOT_LIST}`, D, DOC.copilotCliRef);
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
  // Claude Code reads a file once, by whichever way comes first, so every way in counts there.
  const ways: Verdict[] = [];
  const rank = (x: Verdict): number => (x.answer === "later" && x.matches === 0 ? RANK["not-now"] : RANK[x.answer]);
  for (const s of p.steps) {
    if (s.kind === "listing" || s.kind === "overflow" || s.missingFrom || (s.kind === "missing" && s.depth === undefined) || !is(s.path)) continue;
    if (p.repeats?.has(s) && (p.tool !== "claude-code" || s.trigger === "launch")) continue;
    const x = fromStep(ctx, p, s, t);
    ways.push(x);
    if (!v || rank(x) < rank(v)) v = x;
  }
  if (v?.answer === "later") {
    const more = [...new Set(ways.filter((x) => x.answer === "later" && rank(x) === rank(v!) && !/, through /.test(x.detail)).map((x) => x.detail))].filter((d) => d !== v!.detail);
    if (more.length) v = { ...v, detail: `${v.detail}, or ${more[0]!}${more.length > 1 ? `, or ${more.length === 2 ? "one more way" : `${more.length - 1} more ways`} (asitis loads lists them)` : ""}` };
  }
  // Also read under its own name: no need to say it goes through a link.
  const direct = v && p.steps.find((s) => p.repeats?.has(s) && s.path === t.rel && !s.via);
  if (v && direct) v = { ...v, detail: v.detail.replace(/, through [^\n]*, the same file$/, "") };
  // A command or skill that a CLAUDE.md imports loads as text whatever the listing does with it.
  if (v?.answer === "yes") return p.tool === "claude-code" ? (await claudeExtra(ctx, p, t, kind, v))! : v;
  if (t.doc && ITEMS.has(kind)) {
    const x = await itemVerdict(ctx, p.cwd, p, t.rel, t.doc);
    return v && RANK[v.answer] <= RANK[x.answer] ? v : x;
  }
  if (!v) {
    const s = p.skipped.find((x) => is(x.path));
    const by = p.shadowedBy?.get(t.real);
    if (s && by !== undefined) v = await shadowed(ctx, p, t, by, s);
    else if (s && /could not be read/.test(s.reason)) v = unknown("asitis could not read this file");
    else if (s) v = no(esc(s.reason, 300), ground(s.basis), s.source);
  }
  if (p.tool === "claude-code") v = await claudeExtra(ctx, p, t, kind, v);
  const named = p.refused?.get(t.real);
  if (named && (!v || v.answer === "no") && !v?.importer) return { ...no(`${dp(named.by)} imports it, but ${NAME_REFUSED} ${dp(named.ending)}`, "tested", TESTED), importer: named.by };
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
    const hangs = await hangsOn(ctx.files, real);
    if (hangs) return depends(`${linux}, and there Claude Code skips it ${hangs.unless}`, "tested", TESTED);
    if (real.length) return no(`${dp(real[0]!)} is there, so Claude Code doesn't look for AGENTS.md`, "documented", DOC.claudeAgentsMd);
    const other = want === "AGENTS.md" ? await wrongCaseClaude(ctx, onPath ? p.cwd : dir) : null;
    if (other) return no(`on a Mac or Windows disk ${dp(other)} counts as CLAUDE.md and Claude Code reads that instead; on Linux the name has to be ${want}`, "tested", TESTED);
    if (onPath) return depends(linux, "tested", TESTED);
    if (within(dir, p.cwd)) return depends(`${linux}. There it loads once Claude reads or edits a file in ${place(dir)}`, "tested", TESTED);
  }
  // A name the project's own config adds (CLAUDE.md for Codex, AGENTS.md for Gemini CLI): loads lists the file, not counted.
  if (p.tool === "codex" || p.tool === "gemini-cli") {
    const is = matcher(ctx, t);
    const s = p.steps.find((x) => is(x.path) && !x.counted && (x.trigger === "setting" || x.trigger === "launch"));
    if (s && !(p.tool === "codex" && want.startsWith("AGENTS")) && !(p.tool === "gemini-cli" && want === "GEMINI.md")) return depends(s.trigger === "setting" ? esc(s.when, 300) : `${linux}${p.tool === "gemini-cli" ? ", and context.fileName in .gemini/settings.json names it" : ""}`, "tested", p.tool === "codex" ? CODEX_RAN : s.source);
  }
  if ((p.tool === "codex" && want.startsWith("AGENTS")) || (p.tool === "gemini-cli" && want === "GEMINI.md")) {
    // .claude/agents.md isn't in a folder they look in, in any spelling.
    if (onPath && !within(p.cwd, dirOf(t.rel))) return no(`${p.tool === "codex" ? "Codex" : "Gemini CLI"} doesn't look in ${place(dirOf(t.rel))}`, "documented", p.tool === "codex" ? DOC.codexAgentsMd : DOC.geminiDiscovery);
    if (p.tool === "codex") {
      const is = matcher(ctx, t);
      const s = p.steps.find((x) => is(x.path));
      if (s) return depends(s.trigger === "setting" ? s.when : `${linux}${cutWords(s, t.doc)}`, "tested", CODEX_RAN);
      const skip: Pick<SkippedFile, "reason" | "basis" | "source"> | null = p.skipped.find((x) => is(x.path)) ?? codexOffPath(dirOf(t.rel), p.cwd, await codexRoot(ctx.files, p.cwd));
      if (skip) return no(esc(skip.reason, 300), ground(skip.basis), skip.source);
    } else if (onPath) return depends(linux, "documented", DOC.geminiDiscovery);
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
    if (v.answer === "unknown" && !t.doc && looked(t.rel)) v = (await unreadLink(ctx, p, t)) ?? v;
    v = await orImported(ctx, p, t, v);
    if (v.answer === "unknown" && /(?:^|\/)node_modules\//.test(t.rel)) v = unknown("asitis doesn't look inside node_modules");
    // A pattern with no matching file: it can load, but nothing here makes it.
    if (v.answer === "later" && v.matches === 0) v = { ...v, answer: "not-now", detail: `no file matches yet; it loads ${v.detail}` };
    out.push({ tool, ...v });
  }
  return out;
}

/** An instruction file that's a link to one asitis doesn't read, such as CLAUDE.md to .rules. Claude Code loads it (2.1.357). */
async function unreadLink(ctx: LoadContext, p: LoadPlan, t: Target): Promise<Verdict | null> {
  const to = path.posix.basename(t.real);
  if (to === baseOf(t.rel)) return null;
  const why = `it's a link to ${dp(to)}, and asitis reads only markdown`;
  if (p.tool === "claude-code" && isRule(t.rel)) {
    const s = p.steps.find((x) => x.kind === "missing" && x.path === t.rel && x.note?.includes(UNOPENED));
    return s ? { ...(s.trigger === "launch" ? yes : later)(`${s.trigger === "launch" ? START : esc(s.when, 300)}, or once a file matches if it has paths; ${why}`, "tested", TESTED) } : null;
  }
  if (p.tool === "codex" && p.steps.some((s) => s.path === t.rel && s.kind === "missing")) return yes(`${START}, unless there's nothing in it; ${why}`, "tested", CODEX_RAN);
  if (p.tool === "copilot" && p.steps.some((s) => s.path === t.rel && s.kind === "missing")) return { ...yes(`${START}; ${why}`, "assumed", DOC.copilotCliInstructions) };
  if (p.tool !== "claude-code" || !/^(?:CLAUDE(?:\.local)?|AGENTS)\.md$/.test(baseOf(t.rel))) return unknown(why);
  const dir = scopeOf(t.rel);
  if (baseOf(t.rel) === "AGENTS.md") {
    // Only with no CLAUDE.md about. Beside one that can't be read, or that may import it, nobody knows.
    const at = within(p.cwd, dir) ? p.cwd : dir;
    if ((await countingFiles(ctx.files, at)).length || countingRules(ctx.docs, p.cwd).length || (await wrongCaseClaude(ctx, at))) return unknown(why);
  }
  if (within(p.cwd, dir)) return yes(`${START}, unless there's nothing in it; ${why}`, "tested", TESTED);
  return within(dir, p.cwd) ? later(`when Claude reads or edits a file in ${place(dir)}, unless there's nothing in it; ${why}`, "tested", TESTED) : null;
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

/** What lint says beside the same advice (checks/drift.ts). No word of a symlink: the two files differ, so it would drop one's text. */
const COPILOT_TWICE = ". Copilot CLI reads both files, so with the import it loads AGENTS.md twice";
/** Importing puts all of AGENTS.md into Claude's sessions, and it may be written for another tool or role, so it's offered as a choice. */
const IF_WANTED = "if Claude should follow it too, ";

const importLine = (fromDir: string, target: string): string => {
  const r = path.posix.relative(fromDir || ".", target);
  return `@${r}`;
};

const k0 = (t: Target): Kind => t.doc?.kind.kind ?? classify(t.rel).kind;

/** A file about its folder: README.md, INDEX.md, CONTRIBUTING.md, a template or an example. */
const aboutFolder = (rel: string): boolean => /^(?:readme|index|contributing|changelog|license|notes|overview|todo|_.*|\..*|.*(?:template|example).*)\.[a-z]+$/i.test(baseOf(rel));

/**
 * Whether another file names this one, so renaming or moving it would break something. Looks at every steering
 * file and at the markdown at the top of the project and beside this one. True when one of those can't be read.
 */
async function named(ctx: LoadContext, t: Target): Promise<boolean> {
  const name = baseOf(t.rel);
  if (ctx.docs.some((d) => d.file.real !== t.real && d.text.includes(name))) return true;
  for (const dir of new Set(["", "docs", dirOf(t.rel)])) {
    const pages = [...((await ctx.files.list(dir))?.keys() ?? [])].filter((n) => /\.mdx?$/i.test(n) && join(dir, n) !== t.rel);
    if (pages.length > 40) return true;
    for (const n of pages) {
      const d = await ctx.files.doc(join(dir, n));
      if (!d || (d.file.real !== t.real && d.text.includes(name))) return true;
    }
  }
  return false;
}

/**
 * Whether a file whose name differs only by case is surely meant as instructions, so that a rename can be
 * suggested. docs/agents.md is a page about agents, in the MkDocs repo for one. So
 * only at the top of the project or in .claude, with no page header, nothing that names it, nothing already
 * under the right name, and not beside another spelling of a file an agent would take first.
 */
async function meantAs(ctx: LoadContext, t: Target, want: string): Promise<boolean> {
  const dir = dirOf(t.rel);
  if (want === "SKILL.md") return !(await ctx.files.hasFile(dir, want));
  if (dir !== "" && !(dir === ".claude" && want === "CLAUDE.md")) return false;
  if (!t.doc || t.doc.frontmatter.present || (await named(ctx, t))) return false;
  const names = [...((await ctx.files.list(dir))?.keys() ?? [])];
  // A site or a book at the top: its pages have names like these.
  if (names.some((n) => /^(?:mkdocs\.ya?ml|_config\.ya?ml|book\.toml|_sidebar\.md|conf\.py|docusaurus\.config\.[cm]?[jt]s|SUMMARY\.md)$/.test(n))) return false;
  if (names.some((n) => n !== baseOf(t.rel) && n.toLowerCase() === want.toLowerCase())) return false;
  return !(want.startsWith("AGENTS") && (await wrongCaseClaude(ctx, dir)));
}

/**
 * For an AGENTS.md Claude Code skips: what to do when the CLAUDE.md files that load already say all of it, so an
 * import would only load it twice. Null when they don't.
 */
function alreadySaid(t: Target, loaded: readonly Doc[]): SkillFix | null {
  const mine = stripBlockComments(t.doc!);
  if (!mine.trim()) return {};
  for (const d of loaded) {
    const theirs = stripBlockComments(d);
    if (lineContainment(mine, theirs) < 1) continue;
    const target = t.doc!.file.linkTarget ?? t.rel;
    if (d.text.trim() === t.doc!.text.trim() && d.file.rel === join(dirOf(t.rel), "CLAUDE.md") && target === t.rel) return { fix: `nothing is missing, since ${dp(d.file.rel)} and ${dp(t.rel)} say the same. To keep it that way, make ${dp(d.file.rel)} a symlink to AGENTS.md` };
    return { note: `${dp(d.file.rel)} already has every line of ${dp(t.rel)}, so importing it would only load the same text twice.` };
  }
  return null;
}

async function fixFor(ctx: LoadContext, t: Target, from: string, rows: readonly WhyRow[], p: LoadPlan | null): Promise<SkillFix> {
  const f = await fixWords(ctx, t, from, rows, p);
  return typeof f === "string" ? { fix: f } : (f ?? {});
}

async function fixWords(ctx: LoadContext, t: Target, from: string, rows: readonly WhyRow[], p: LoadPlan | null): Promise<string | SkillFix | undefined> {
  const renameWords = (to: string, verb = "rename it"): string => (pasteable(t.rel) && pasteable(to) ? `${verb}: git mv ${t.rel} ${to} (or mv, if Git doesn't track it yet)` : `${verb} to ${dp(to)} with git mv, or mv if Git doesn't track it yet`);
  const exists = async (rel: string): Promise<boolean> => ctx.files.hasEntry(dirOf(rel), baseOf(rel));
  const claude = rows.find((r) => r.tool === "claude-code");
  const want = wantedName(t.rel);
  if (want) return (await meantAs(ctx, t, want)) ? renameWords(join(dirOf(t.rel), want)) : undefined;
  // An instruction file in another tool's folder is that tool's, and a CLAUDE.md there helps nobody.
  if (/(?:^|\/)\.(?!claude\/)[^/]+\//.test(t.rel) && k0(t) === "agents-md") return undefined;
  if (looseSkill(t)) {
    const to = join(t.rel.slice(0, -3), "SKILL.md");
    return (await exists(t.rel.slice(0, -3))) || (await named(ctx, t)) ? undefined : /\.\.\//.test(t.doc?.text ?? "") ? { note: "No fix to suggest: moving it into a skill folder of its own would break the paths in it that start with ../." } : `if it's meant as a skill, move it to ${dp(to)}, with a name and a description in its frontmatter`;
  }
  const by = p?.shadowedBy?.get(t.real);
  if (claude?.importer && claude.answer === "unknown" && pasteable(t.rel)) return `put ${importLine(dirOf(claude.importer), t.rel)} on a line of its own in ${dp(claude.importer)}`;
  // A skill's own AGENTS.md is its reference text; imported from CLAUDE.md it would load in every session.
  if (k0(t) === "agents-md" && (await ctx.files.inSkill(dirOf(t.rel)))) return undefined;
  if ((claude?.answer === "no" || claude?.maybe) && by !== undefined && t.doc) {
    const counting = await countingFiles(ctx.files, within(from, scopeOf(t.rel)) ? from : scopeOf(t.rel));
    const loaded: Doc[] = [];
    for (const c of counting) { const d = await ctx.files.doc(c); if (d) loaded.push(d); }
    const said = alreadySaid(t, loaded);
    if (said) return said;
    const here = loaded.filter((d) => scopeOf(d.file.rel) === scopeOf(t.rel));
    const target = t.doc.file.linkTarget ?? t.rel;
    // From a folder below the file, an import of it counts as external and waits for an approval.
    if (!within(scopeOf(t.rel), from)) return undefined;
    const theirs = await notYours(ctx, t.rel);
    if (theirs) return { note: `No fix to suggest: ${theirs}.` };
    if (here.length) {
      const d = here[0]!;
      const file = d.file.linkTarget ?? d.file.rel;
      const line = importLine(dirOf(file), target);
      if (!/^@[A-Za-z0-9._/+-]+$/.test(line)) return `${IF_WANTED}import it from ${dp(file)}, on a line of its own`;
      return mentions(d, t) ? `put ${line} on a line of its own in ${dp(file)}, outside code and comments` : `${IF_WANTED}add the line ${line} to ${dp(file)}${baseOf(file) === "CLAUDE.md" && baseOf(target) === "AGENTS.md" ? COPILOT_TWICE : ""}`;
    }
    const beside = join(scopeOf(t.rel), "CLAUDE.md");
    if (dirOf(t.rel) === scopeOf(t.rel)) return `${IF_WANTED}${(await exists(beside)) ? `add the line @AGENTS.md to ${dp(beside)}` : `add ${dp(beside)} with the line @AGENTS.md`}${COPILOT_TWICE}${(await gitignored(ctx.sandbox, new Set(), beside)) ? `. Git ignores ${dp(beside)}, so this only helps this checkout` : ""}`;
    return undefined;
  }
  const k = t.doc?.kind.kind ?? classify(t.rel).kind;
  const inRules = /(?:^|\/)\.claude\/rules\/(?:[^\n]*\/)?[^/]+$/.test(t.rel);
  if (inRules && claude?.answer === "no" && /\.(?:md|mdc|markdown)$/i.test(t.rel) && !t.rel.endsWith(".md")) {
    const to = t.rel.replace(/\.[a-z]+$/i, ".md");
    if (aboutFolder(t.rel) || (t.rel.toLowerCase() !== to.toLowerCase() && (await exists(to)))) return undefined;
    const fm = t.doc?.frontmatter.data;
    return `${renameWords(to)}${fm && fm["globs"] !== undefined && fm["paths"] === undefined ? ". Write its globs as paths too, or it loads in every session" : ""}`;
  }
  if ((k === "claude-command" || k === "claude-agent") && /\.md$/i.test(t.rel) && !t.rel.endsWith(".md")) return renameWords(t.rel.replace(/\.md$/i, ".md"));
  if (/^(?:[^\n]*\/)?\.github\/instructions\//.test(t.rel) && /\.md$/i.test(t.rel) && k === "markdown") {
    if (aboutFolder(t.rel) || (await named(ctx, t))) return undefined;
    const to = `${t.rel.slice(0, -3)}.instructions.md`;
    return (await exists(to)) ? undefined : `if Copilot should follow it, ${renameWords(to)}, and give it an applyTo pattern`;
  }
  if (k === "claude-agent" && claude?.answer === "no" && /has no /.test(claude.detail)) return aboutFolder(t.rel) || (await named(ctx, t)) ? undefined : "if it's meant as a subagent, give it a name and a description in the frontmatter at the top";
  if (k !== "skill" || !t.doc) return undefined;
  const sp = skillPath(t.rel);
  const folder = dirOf(t.rel);
  const name = baseOf(folder);
  if (sp && sp.folder === ".claude/skills" && sp.below.length > 1 && claude?.answer === "no") {
    // Part of the skill around it, or an example in it.
    for (let d = dirOf(folder); within(d, join(sp.holder, ".claude/skills")) && d !== join(sp.holder, ".claude/skills"); d = dirOf(d)) if (await ctx.files.hasFile(d, "SKILL.md")) return undefined;
    const to = join(join(sp.holder, ".claude/skills"), name);
    if (await exists(to)) return undefined;
    const stuck = await whyNotMove(ctx, folder);
    return stuck ? { note: `No fix to suggest: ${stuck}.` } : `move the folder ${dp(folder)} to ${dp(to)}`;
  }
  const missing = rows.filter((r) => r.answer === "no" && /no description|needs a name and a description|no frontmatter/.test(r.detail));
  if (missing.length) return "give it a name and a description in frontmatter that starts on line 1";
  if (sp && sp.below.length === 1 && rows.some((r) => r.answer === "no")) {
    const twin = sp.folder === ".agents/skills" && claude?.answer === "no" ? ".claude/skills" : sp.folder === ".claude/skills" && rows.some((r) => r.tool === "codex" && /only$/.test(r.detail)) ? ".agents/skills" : null;
    const to = twin ? join(join(sp.holder, twin), name) : "";
    if (twin && !(await exists(to))) return linkSkill(ctx, t.rel, t.doc, sp.holder, to);
  }
  return undefined;
}

// ---------------------------------------------------------------- the report

/** Whether agents have any reason to look at this path by themselves. */
function agentFile(t: Target, kind: Kind): boolean {
  const base = baseOf(t.rel);
  if (kind !== "markdown") return true;
  if (wantedName(t.rel) || looseSkill(t) || /^(?:AGENT\.md|Agents\.md|Claude\.md|AGENTS\.(?:override|local)\.md)$/.test(base)) return true;
  if (/(?:^|\/)\.claude\/rules\//.test(t.rel) || /(?:^|\/)\.github\/copilot-instructions\.md$/.test(t.rel)) return true;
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

/** Every other instruction file name that links to the same file, when that's one asitis doesn't read. CLAUDE.md first. */
async function unreadLinks(ctx: LoadContext, t: Target): Promise<Target[]> {
  if (t.doc) return [];
  const out: Target[] = [];
  const rels = (ctx.walk.unlinted ?? []).map((u) => u.path).filter((rel) => rel !== t.rel && looked(rel));
  for (const rel of rels.sort((a, b) => Number(baseOf(b) === "CLAUDE.md") - Number(baseOf(a) === "CLAUDE.md"))) if ((await ctx.files.real(rel)) === t.real) out.push({ rel, real: t.real, doc: null });
  return out;
}

/**
 * The path agents reach a file through, when its own path is no place they look: team/deploy.md with
 * .claude/skills/deploy/SKILL.md a link to it. Null when its own path will do.
 */
async function reachedAs(ctx: LoadContext, t: Target): Promise<Target | null> {
  if (t.doc && t.doc.kind.kind !== "markdown") return null;
  // A link to .rules, which isn't markdown, so there's no parsed doc to find the others by.
  if (!t.doc) return looked(t.rel) ? null : ((await unreadLinks(ctx, t))[0] ?? null);
  const d = ctx.docs.find((x) => x.file.real === t.real && x.file.rel !== t.rel && x.file.root === ctx.sandbox.primary && x.kind.kind !== "markdown");
  return d ? { rel: d.file.rel, real: t.real, doc: d } : null;
}

const ABOVE_NOTE = "This folder is part of a bigger Git repository, and asitis read only this folder. Pass --root <repository root> so the files above it count.";

/** Whether the folder asitis was given sits below a repository's root. */
const insideRepository = (ctx: LoadContext): boolean => gitAbove(ctx.sandbox.primary.real) === "above";

export async function why(ctx: LoadContext, asked: Target, from: string, tools: readonly ToolId[]): Promise<WhyReport> {
  const command = geminiCommand(asked.rel, from);
  if (command && !asked.doc) {
    const ask = tools.includes("gemini-cli");
    const own = command.holder === from ? null : geminiCommand(asked.rel, command.holder)!.row;
    return {
      file: asked.rel,
      from,
      rows: ask ? [command.row] : [],
      ...(ask && own ? { own: { from: command.holder, rows: [own] } } : {}),
      headline: `${dp(asked.rel)} is a Gemini CLI command. asitis can't say whether another agent uses it.`,
      problems: [],
      notes: ask ? ["asitis doesn't read .toml files, and Gemini CLI skips a command that has no prompt or doesn't parse."] : [],
    };
  }
  const as = await reachedAs(ctx, asked);
  const t = as ?? asked;
  const kind = t.doc?.kind.kind ?? classify(t.rel).kind;
  const itself = agentFile(t, kind);
  const links = await unreadLinks(ctx, asked);
  // One file under several names: an agent that doesn't take this name may take another.
  const allRows = async (dir: string): Promise<WhyRow[]> => {
    const rs = await rowsFor(ctx, t, dir, tools, plans);
    for (const other of links) {
      if (other.rel === t.rel) continue;
      for (const [i, x] of (await rowsFor(ctx, other, dir, tools, plans)).entries()) if (RANK[x.answer] < RANK[rs[i]!.answer]) rs[i] = as ? x : { ...x, detail: `through ${dp(other.rel)}, the same file: ${x.detail}` };
    }
    return rs;
  };
  const known = new Map<string, Promise<LoadPlan>>();
  const plans: Plans = (dir, tool) => {
    const key = `${tool}\0${dir}`;
    let p = known.get(key);
    if (!p) known.set(key, (p = plan(ctx, dir, tool)));
    return p;
  };
  const cut = insideRepository(ctx);
  // An AGENTS.md loads in Claude Code when nothing above it is a CLAUDE.md, and here the folders above can't be seen.
  const unseen = (rs: WhyRow[]): WhyRow[] => (!cut || kind !== "agents-md" ? rs : rs.map((r) => (r.tool === "claude-code" && !r.importer && (r.answer === "yes" || r.answer === "later") ? { ...r, ...depends(`${r.detail}, unless a folder above this one has a CLAUDE.md; asitis hasn't looked there`, r.basis ?? "documented", r.source ?? DOC.claudeAgentsMd) } : r)));
  const all = unseen(await allRows(from));
  const loadsAs = (r: WhyRow): boolean => r.answer === "yes" || r.answer === "later" || r.answer === "not-now" || r.answer === "depends";
  const rows = itself ? all : all.filter((r) => !r.maybe && (loadsAs(r) || r.importer));
  const report: WhyReport = { file: asked.rel, from, rows, problems: problemsOf(t), notes: cut ? [ABOVE_NOTE] : [] };

  if (!itself) {
    const skill = await skillAbove(ctx, t.rel);
    const start = `${dp(t.rel)} isn't a file agents load by themselves`;
    if (!rows.length && !skill && AGENT_CONFIG.test(t.rel)) report.headline = `${dp(t.rel)} is an agent's settings or part of its setup, which asitis why doesn't cover. The agent may well read it by itself.`;
    else report.headline = rows.length ? `${start}, but ${dp(rows.find((r) => r.importer)?.importer ?? "another file")} ${rows.some(loadsAs) ? "imports" : "names"} it.` : skill ? `${start}. It's part of the skill in ${dp(skill)}, and an agent opens it when that skill tells it to.` : `${start}, and nothing they load imports it.`;
    const link = !rows.length && !skill && all.some((r) => r.maybe) ? await couldImport(ctx, await plans(from, all.find((r) => r.maybe)!.tool)) : null;
    if (link) report.headline = `${start}, and nothing asitis read imports it. ${link.link !== undefined ? `${link.names} is ${link.because}, so it can't tell whether that file does` : `${link.names} could: ${link.because}, so it can't tell`}.`;
  }
  // The project's own .codex/config.toml can name any file.
  if (!itself && rows.length && !rows.some((r) => r.importer) && rows.every((r) => r.tool === "codex")) report.headline = `${dp(t.rel)} isn't a file agents load by themselves, but the project's .codex/config.toml names it for Codex.`;
  if (as) report.headline = `Agents reach ${dp(asked.rel)} through ${links.length > 1 ? `${links.slice(0, -1).map((l) => dp(l.rel)).join(", ")} and ${dp(links[links.length - 1]!.rel)}, links` : `${dp(as.rel)}, a link`} to it.`;
  const dead = rows.filter((r) => r.matches === 0);
  if (dead.length && rows.every((r) => r.matches === 0 || !loadsAs(r))) {
    const pats = dead[0]!.patterns ?? [];
    report.headline = `No file matches ${patternWords(pats)} right now, so it doesn't load.${dead.some((r) => r.tool === "cursor") && pats.some(rootOnly) ? " Per Cursor's docs, a pattern without a slash matches in the root folder only." : ""}`;
  }

  const own = ownFolder(t.rel);
  // A link to a folder further up (a loop) is the start folder again.
  const realDir = async (d: string): Promise<string | null> => ctx.sandbox.resolveReal(ctx.files.abs(d)).then((x) => x.real, () => null);
  if (own !== from && (await ctx.files.list(own)) !== null && (await realDir(own)) !== (await realDir(from))) {
    const there = unseen(await allRows(own));
    const changed = there.filter((r) => {
      const was = all.find((x) => x.tool === r.tool)!;
      return was.answer !== r.answer && (itself || (loadsAs(r) && !r.maybe));
    });
    if (changed.length) report.own = { from: own, rows: changed };
  }
  const claudePlan = tools.includes("claude-code") ? await plans(from, "claude-code") : null;
  if (itself) {
    const { fix, note } = await fixFor(ctx, t, from, rows, claudePlan);
    if (fix) report.fix = fix;
    if (note) report.notes = [note, ...report.notes];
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
