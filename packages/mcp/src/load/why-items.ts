// asitis why for the files agents list by name and open on use: skills, and Claude Code's commands and
// subagents.
//
// Which folders each tool reads comes from skill-fields.ts, and where a Claude Code item sits seen from
// the start folder comes from planClaude (LoadPlan.items). What this file adds is whether the file in
// that place is one the tool takes. Sources, read 28 December 2026 unless noted:
// - Claude Code: run with 2.1.357 (macOS, claude -p, project settings only, 28 December 2026). A skill is
//   listed under its folder's name whatever its frontmatter looks like; with none, or with YAML that
//   doesn't parse, the first line of the body stands in for the description. .claude/skills/a/b/SKILL.md,
//   .claude/skills/x.md and folders named synced or anthropic-skills are not loaded. A command loses to a
//   skill of the same name anywhere up to the Git root, and an item in a folder nearer the start folder wins over one above it.
//   Nothing above the Git root is listed, though CLAUDE.md files above it load. Subagents need a name and
//   a description. An upper-case .MD is not read. disable-model-invocation takes true, yes, on, 1 or "true".
// - Codex: codex-rs/ext/skills/src/host_roots.rs and loader/discovery.rs, commit 11be221f5a: .agents/skills
//   from the start folder up to the project root, plus .codex/skills of each project config folder, walked
//   but not into hidden folders. Run with Codex CLI 0.179.0 (codex exec, macOS, 31 December 2026): it goes six
//   folders down, looks only in the start folder when there's no Git repository, and skips a SKILL.md that is
//   itself a link, isn't UTF-8, starts with a byte order mark, has no description, closes its frontmatter with
//   "..." or has metadata that isn't a mapping. Not handled: policy.products in agents/openai.yaml without codex
//   hides a skill, and a space before the opening --- doesn't.
//   The Codex integration in VS Code also reads .github/skills (DOC.vscodeSkillsRef).
// - Gemini CLI: skillManager.ts and skillLoader.ts, v0.74.1: the start folder's .gemini/skills and then
//   .agents/skills, one folder deep, name and description needed, off in a folder you don't trust. Skills go
//   into a map by name, so the later one, .agents, replaces the earlier.
// - Copilot (DOC.copilotCliRef): skills "in priority order (first found wins for duplicate names)":
//   .github/skills, .agents/skills, .claude/skills, then a parent folder's .github/skills. .copilot/skills came
//   with 1.0.129 (changelog) and isn't in that order yet. Commands in .claude/commands "have lower priority
//   than skills with the same name". Agents: .github/agents from the start folder up to the Git root, then
//   .claude/agents the same way; with one ID (the path without its ending) "the first agent loaded is used".
// - Grok Build, Copilot CLI, VS Code and Kiro: their skills pages. Where a page says a field is required
//   but not what happens without it, the answer is "can't tell".

import path from "node:path";
import type { Doc } from "../doc.js";
import { dp } from "../escape.js";
import { CODEX_SKILL_FILE, implicitInvocationOff } from "../policy/codex-skill.js";
import { skillTool } from "../skill-fields.js";
import type { LoadContext } from "./context.js";
import type { ClaudeFields } from "../claude-fields.js";
import { chainTo, claudeOf, gitRootOf, join, pluginOf, rulePatterns, within } from "./files.js";
import { pluginWords } from "./claude.js";
import { codexRoot } from "./codex-chain.js";
import { GEMINI_TRUST, geminiSettings } from "./gemini.js";
import { patternList } from "./glob.js";
import { claudePaths, deadWords } from "./claude-paths.js";
import { countClaude, countMatches } from "./match.js";
import { DOC } from "./sources.js";
import type { LoadPlan, ToolId } from "./types.js";
import { depends, later, no, unknown, yes, type Ground, type Verdict, type WhyRow } from "./why-types.js";

export const TESTED = "run with Claude Code 2.1.357 on macOS, 28 December 2026";
export const CODEX_RAN = "run with Codex CLI 0.179.0 (codex exec) on macOS, 31 December 2026";
const CODEX_ROOTS = "https://github.com/openai/codex/blob/11be221f5a8623e7a9e32b446a26106eec7ccca4/codex-rs/ext/skills/src/host_roots.rs";
const CODEX_NAME_MAX = 64;
const KIRO_SKILLS = "https://kiro.dev/docs/skills/";
/** Folder names Claude Code keeps for itself (run with 2.1.357). */
const RESERVED = new Set(["synced", "anthropic-skills"]);
const LISTED = "name and description when a session starts, the rest when it's used";

const place = (dir: string): string => (dir ? dp(dir) : "the project root");

export interface SkillPath {
  /** Folder that holds the skills folder ("" for the root). */
  holder: string;
  /** ".claude/skills". */
  folder: string;
  /** Folders between the skills folder and SKILL.md, or to the loose file. */
  below: string[];
  name: string;
}

/** Where a path sits under an agent's skills folder, or null when it is under none. */
export function skillPath(rel: string): SkillPath | null {
  const parts = rel.split("/");
  for (let i = parts.length - 2; i >= 1; i--) {
    if (parts[i] !== "skills" || !/^\.[a-z]+$/.test(parts[i - 1]!)) continue;
    return { holder: parts.slice(0, i - 1).join("/"), folder: `${parts[i - 1]}/skills`, below: parts.slice(i + 1, -1), name: parts[parts.length - 1]! };
  }
  return null;
}

/** Every path the walk found to one file, the one asked about first. */
export function pathsOf(ctx: LoadContext, rel: string, real: string): string[] {
  const out = new Set([rel]);
  for (const d of ctx.docs) if (d.file.real === real && d.file.root === ctx.sandbox.primary) out.add(d.file.rel);
  return [...out];
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
/** Claude Code takes true, yes, on, 1 and "true" for this field; YAML 1.2 reads yes and on as strings. */
export const on = (v: unknown): boolean => v === true || (typeof v === "string" && /^(?:true|yes|on|1)$/i.test(v.trim())) || v === 1;
const off = (v: unknown): boolean => v === false || (typeof v === "string" && /^(?:false|no|off|0)$/i.test(v.trim())) || v === 0;

export interface Item {
  rel: string;
  doc: Doc;
  paths: string[];
  data: Record<string, unknown> | null;
  /** The YAML is there and doesn't parse, so the fields can't be read here. */
  broken: boolean;
}

function itemOf(ctx: LoadContext, rel: string, doc: Doc): Item {
  const f = doc.frontmatter;
  const bad = f.problems.filter((p) => p.rule === "frontmatter-yaml" || p.rule === "frontmatter-not-mapping" || p.rule === "frontmatter-too-large");
  return { rel, doc, paths: pathsOf(ctx, rel, doc.file.real), data: f.present ? f.data : null, broken: bad.length > 0 };
}

function patternVerdict(ctx: LoadContext, who: string, patterns: string[], bases: string[], ground: "documented" | "tested", source: string): Verdict {
  const m = countMatches(ctx, patterns, bases);
  const matches = m.complete ? m.count : m.count || null;
  return { ...later(`when ${who} works with a file matching ${patternWords(patterns)}`, ground, source), patterns, matches };
}

export const patternWords = (patterns: readonly string[]): string => `${patterns.slice(0, 5).map((p) => (/^[A-Za-z0-9._/*?{}[\],!+-]{1,120}$/.test(p) ? p : dp(p))).join(", ")}${patterns.length > 5 ? " and more" : ""}`;

/** A rule or skill with paths, for a session started in `start`. */
export function claudePathsVerdict(ctx: LoadContext, patterns: readonly string[], base: string, start: string, g: Ground, source: string, through = ""): Verdict {
  const m = countClaude(ctx, patterns, base, start, true);
  if (m.gaveUp) return { ...unknown("its paths are more than asitis works out, so it can't say which files they match"), patterns, matches: null };
  const c = claudePaths(patterns);
  if (c.unsure.length) return { ...unknown(`asitis doesn't know which files Claude Code matches with ${patternWords(c.unsure)}`), patterns, matches: null };
  if (c.lines.every((l) => l.negated)) return no(c.dead.length ? `paths ${c.dead.slice(0, 2).map(deadWords).join("; ")}` : "its paths name no files to match, only comments or files to leave out", "tested", TESTED);
  const inside = start !== "" && within(start, base) ? ` in ${place(start)}` : "";
  return { ...later(`when Claude reads or edits a file${inside} matching ${patternWords(patterns)}${base && !within(start, base) ? ` (inside ${place(base)})` : ""}${through}`, g, source), patterns, matches: m.count === 0 && !m.complete ? null : m.count };
}

// ---------------------------------------------------------------- Claude Code

/** Whether something nearer the start folder has the same name, which is the one Claude Code takes. */
async function nearer(ctx: LoadContext, cwd: string, holder: string, tail: string, real: string): Promise<string | null> {
  const chain = chainTo(cwd).filter((d) => d !== holder && within(d, holder)).reverse();
  for (const d of chain) {
    const rel = join(d, tail);
    const at = rel.lastIndexOf("/");
    if (!(await ctx.files.hasFile(rel.slice(0, at), rel.slice(at + 1)))) continue;
    if ((await ctx.files.real(rel)) === real) continue;
    // One the model can't call isn't on its list, and then the one above is (2.1.357).
    const d2 = await ctx.files.doc(rel);
    if (!d2 || claudeOf(d2).data["disable-model-invocation"] !== true) return rel;
  }
  return null;
}

async function claudeItemRow(ctx: LoadContext, cwd: string, plan: LoadPlan, it: Item, what: "skill" | "command" | "subagent"): Promise<Verdict> {
  const at = plan.items?.get(it.doc.file.real);
  const T = "tested" as const;
  if (what !== "skill" && !it.paths.some((p) => p.endsWith(".md"))) return no("Claude Code reads files ending in .md, in lower case", T, TESTED);
  if (!at || at.at === "no") {
    const under = it.paths.map(skillPath).find((p) => p?.folder === ".claude/skills");
    if (under && !under.below.length) return no("SKILL.md sits straight in .claude/skills; it needs a folder of its own there", T, TESTED);
    if (under) return no("it's more than one folder down; Claude Code reads .claude/skills/<name>/SKILL.md", T, TESTED);
    // A plugin keeps its skills in a folder of its own, not in one an agent reads.
    const plugin = it.paths.some(skillPath) ? null : await pluginOf(ctx.files, it.rel);
    if (plugin) return no(pluginWords(plugin), "documented", DOC.claudeSkills);
    return no("Claude Code reads skills from .claude/skills only", T, TESTED);
  }
  if (at.at === "above") return no(`it's above ${place((await gitRootOf(ctx.files, cwd)) ?? "")}, the Git root; Claude Code looks for ${what}s up to there and no further`, T, TESTED);
  if (at.at === "sibling") return no(`it's in ${place(at.holders[0] ?? "")}, which is not the start folder, above it or below it`, "documented", DOC.claudeSkills);
  if (at.at === "nested" && what !== "skill") return no(`it's in ${place(at.holders[0] ?? "")}, below the start folder; Claude Code takes ${what}s from the start folder and the folders above it`, T, TESTED);
  const f = claudeOf(it.doc);
  const data = f.data;
  const filled = (v: unknown): boolean => typeof v === "string" && v.trim() !== "";
  if (f.tooLarge) return no("its frontmatter is over 64 KB, and Claude Code skips such a file", T, TESTED);
  if (f.how === "unsure") return unknown("its frontmatter isn't valid YAML, and asitis can't say what Claude Code reads from it");
  if (what === "subagent") {
    if (f.how === "failed") return no("its frontmatter doesn't parse, and a subagent needs a name and a description", T, TESTED);
    if (!filled(data["name"]) || !filled(data["description"])) return no(`its frontmatter has no ${filled(data["name"]) ? "description" : filled(data["description"]) ? "name" : "name and description"}${f.how === "none" && it.doc.text.trimStart().startsWith("---") ? " Claude Code can see (it has to start on line 1 and end with ---)" : ""}, and Claude Code skips a subagent without both`, T, TESTED);
  }
  // The folder name (or file name) is the item's name.
  const claudePath = it.paths.find((p) => /(?:^|\/)\.claude\/(?:skills|commands|agents)\//.test(p)) ?? it.rel;
  const tail = claudePath.slice(claudePath.lastIndexOf(".claude/"));
  const name = what === "skill" ? tail.split("/")[2]! : tail.split("/").slice(2).join(":").replace(/\.md$/, "");
  if (what === "skill" && RESERVED.has(name)) return no(`Claude Code keeps the folder name ${name} for its own skills and skips this one`, T, TESTED);
  if (at.at === "yes") {
    if (what !== "subagent") for (const h of at.holders) {
      const by = await nearer(ctx, cwd, h, tail, it.doc.file.real);
      if (by) return no(`${dp(by)} has the same name and is nearer the start folder, so it wins`, T, TESTED);
    }
    if (what === "subagent") {
      const same = ctx.docs.find((d) => d.kind.kind === "claude-agent" && d.file.real !== it.doc.file.real && text(claudeOf(d).data["name"]) === text(data["name"]) && (plan.items?.get(d.file.real)?.at === "yes") && plan.items!.get(d.file.real)!.holders.some((h) => at.holders.every((mine) => h !== mine && within(h, mine))));
      if (same) return no(`${dp(same.file.rel)} has the same name and is nearer the start folder, so it wins`, T, TESTED);
      // In one folder only one of them is listed, and no doc says which. In three runs it was the last by path.
      const twin = ctx.docs.find((d) => d.kind.kind === "claude-agent" && d.file.rel.endsWith(".md") && d.file.real !== it.doc.file.real && text(claudeOf(d).data["name"]) === text(data["name"]) && text(claudeOf(d).data["description"]) !== "" && plan.items?.get(d.file.real)?.at === "yes" && plan.items!.get(d.file.real)!.holders.some((h) => at.holders.includes(h)));
      if (twin) return depends(`${dp(twin.file.rel)} has the same name, Claude Code loads only one of them, and its docs don't say which`, T, TESTED);
    }
  }
  if (what === "command" && !name.includes(":")) {
    const git = await gitRootOf(ctx.files, cwd);
    for (const h of chainTo(cwd)) if ((git === null || within(h, git)) && (await ctx.files.hasFile(join(h, `.claude/skills/${name}`), "SKILL.md"))) return no(`the skill ${dp(join(h, `.claude/skills/${name}/SKILL.md`))} has the same name, and the skill wins`, T, TESTED);
  }
  const who = name.length <= 80 && /^[\w.:-]+$/.test(name) ? `/${name}` : `/ and its name`;
  if (what !== "subagent" && on(data["disable-model-invocation"])) {
    if (off(data["user-invocable"])) return no("disable-model-invocation and user-invocable: false together leave nobody who can use it", T, TESTED);
    return depends(`only when you type ${who}; disable-model-invocation keeps it out of Claude's list`, T, TESTED);
  }
  const patterns = what === "skill" ? rulePatterns(it.doc) : [];
  if (at.at === "nested") {
    const h = at.holders[0]!;
    const v = listed(it, what, f, filled(data["description"]));
    const when = `once Claude reads or edits a file in ${place(h)}`;
    return later(v.detail.startsWith("but ") ? `${when}, ${v.detail}` : v.detail.replace("when a session starts", when), T, TESTED);
  }
  // A skill's paths count from the start folder, wherever the skill is (2.1.357).
  if (patterns.length) return claudePathsVerdict(ctx, patterns, cwd, cwd, "tested", TESTED);
  return listed(it, what, f, filled(data["description"]));
}

/** What Claude's list shows for an item that loads at the start: its description, its first line, or only its name. */
function listed(it: Item, what: "skill" | "command" | "subagent", f: ClaudeFields, described: boolean): Verdict {
  const { data } = f;
  const T = "tested" as const;
  if (what === "skill" && it.doc.text.trim() === "") return yes("but the file is empty, so only its name is listed", T, TESTED);
  if (what !== "subagent") {
    const first = "so the first line of the text stands in for the description";
    if (f.how === "none") return yes(/^(?:---|<!--)/.test(it.doc.text.trimStart()) ? "but only its name: the frontmatter has to start on line 1 and end with ---, so Claude doesn't see the description" : `${LISTED}; it has no frontmatter, ${first}`, T, TESTED);
    if (f.how === "failed") return yes(`${LISTED}; its frontmatter can't be read, ${first}`, T, TESTED);
    if (what === "skill" && !described && typeof data["description"] !== "number" && typeof data["description"] !== "boolean") return yes(`${LISTED}; it has no description, ${first}`, T, TESTED);
  }
  if (what === "skill" && off(data["user-invocable"])) return yes(`${LISTED}; user-invocable: false hides it from your / menu`, T, TESTED);
  return yes(LISTED, T, TESTED);
}

// ---------------------------------------------------------------- the other agents

type SkillRow = (ctx: LoadContext, cwd: string, it: Item, p: SkillPath) => Promise<Verdict>;

const outsideStart = (cwd: string, h: string): string => (within(h, cwd) ? `it's in ${place(h)}, below the start folder` : within(cwd, h) ? `it's in ${place(h)}, above the start folder` : `it's in ${place(h)}, which is not the start folder or above it`);

interface Rival { rel: string; name: string; at: SkillPath }

/** The other skills in the project an agent could load: each path, with its name. One without a name and a description isn't loaded, so it's no rival. */
function rivals(ctx: LoadContext, it: Item): Rival[] {
  const out: Rival[] = [];
  for (const d of ctx.docs) {
    if (d.kind.kind !== "skill" || d.file.root !== ctx.sandbox.primary || d.file.real === it.doc.file.real) continue;
    const at = skillPath(d.file.rel);
    const x = itemOf(ctx, d.file.rel, d);
    if (at && !x.broken && x.data && text(x.data["name"]) && text(x.data["description"])) out.push({ rel: d.file.rel, name: text(x.data["name"]), at });
  }
  return out;
}

/** The order Gemini CLI reads its project folders in. A later one replaces a skill of the same name. */
const GEMINI_ORDER = [".gemini/skills", ".agents/skills"];
/** loadSkillFromFile: characters a file name can't have become a dash. */
const geminiName = (name: string): string => name.replace(/[:\\/<>*?"|]/g, "-");
/** The order Copilot takes the start folder's skills in. The first one of a name is used. */
const COPILOT_ORDER = [".github/skills", ".agents/skills", ".claude/skills"];

/** Where a skill comes in Copilot's order, or null for a place its docs don't rank. */
function copilotRank(cwd: string, at: SkillPath): number | null {
  if (at.holder === cwd) return COPILOT_ORDER.includes(at.folder) ? COPILOT_ORDER.indexOf(at.folder) : null;
  return COPILOT_ORDER.length + chainTo(cwd).length - chainTo(at.holder).length;
}
/** Whether Copilot looks in this folder at all in a session started in cwd. */
const copilotLooks = (cwd: string, git: string | null, at: SkillPath): boolean =>
  at.below.length <= 1 && (at.holder === cwd ? skillTool("copilot-cli").folders.includes(at.folder) : at.folder === ".github/skills" && within(cwd, at.holder) && git !== null && within(at.holder, git));

const CODEX_NO_LINK = "its SKILL.md is a link, and Codex skips those; a link to the whole skill folder works";
/** Folders Codex goes down below a skills folder before it stops. */
const CODEX_DEPTH = 6;

function isUtf8(buf: Buffer): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

const codexRow: SkillRow = async (ctx, cwd, it, p) => {
  const T = "tested" as const;
  const src = CODEX_RAN;
  const f = it.doc.frontmatter;
  if (p.below.some((d) => d.startsWith("."))) return no("it's inside a hidden folder, and Codex doesn't look in those", T, src);
  if (p.below.length > CODEX_DEPTH) return no(`it's more than ${CODEX_DEPTH} folders below ${p.folder}, and Codex doesn't look that deep`, T, src);
  if (!within(cwd, p.holder)) return no(`${outsideStart(cwd, p.holder)}; Codex reads skills from the start folder up to the Git root`, T, src);
  const root = await codexRoot(ctx.files, cwd);
  const above = !within(p.holder, root.top);
  if (above && root.how === "git") return no(`it's above ${place(root.top)}, the Git root where Codex stops`, T, src);
  if (above && root.how === "none") return no(`${outsideStart(cwd, p.holder)}, and without a Git repository Codex reads skills from the start folder only`, T, src);
  if ((await ctx.files.list(join(p.holder, [p.folder, ...p.below].join("/"))))?.get(p.name) === "symlink") return no(CODEX_NO_LINK, T, src);
  if (it.doc.text.startsWith("\uFEFF")) return no("it starts with a byte order mark, so Codex doesn't see its frontmatter and skips it", T, src);
  if (!isUtf8(it.doc.file.buf)) return no("it isn't valid UTF-8, and Codex skips it", T, src);
  if (it.broken) return unknown("its frontmatter doesn't parse, and Codex repairs some YAML but not all");
  if (!it.data) return no("it has no frontmatter on line 1, and Codex skips a skill without a description", T, src);
  if (it.doc.lines.line(f.endLine).trim() === "...") return no("its frontmatter ends with ... instead of ---, and Codex skips it", T, src);
  if (!text(it.data["description"])) return no("it has no description, and Codex skips a skill without one", T, src);
  if ([...text(it.data["name"])].length > CODEX_NAME_MAX) return no(`its name is over ${CODEX_NAME_MAX} characters, and Codex skips it`, T, src);
  if (it.data["metadata"] != null && (typeof it.data["metadata"] !== "object" || Array.isArray(it.data["metadata"]))) return no("its metadata isn't a set of keys and values, and Codex skips it", T, src);
  if (await codexManual(ctx, it.doc)) return depends(`only when you name it yourself; ${dp(join(path.posix.dirname(it.doc.file.linkTarget ?? it.doc.file.rel), CODEX_SKILL_FILE))} turns off automatic use`, T, src);
  const manual = on(it.data["disable-model-invocation"]) ? "; Codex ignores disable-model-invocation, so it can pick this one by itself" : "";
  const detail = `its name when a session starts, the rest when it's used${manual}`;
  if (above) return depends(`only if ${place(p.holder)} is in the same Git repository, which asitis can't see from here: ${detail}`, T, src);
  return yes(detail, T, src);
};

/**
 * The name Gemini CLI lists a skill under, or null when it skips the file (skillLoader.ts, and runs of 0.74.1): name
 * and description from the YAML when both are text, else from lines that start with name: and description:, in any
 * case and with nothing after them if need be. So broken YAML and an empty description are fine.
 */
function geminiSkillName(it: Item): string | null {
  const block = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(it.doc.text)?.[1];
  if (block === undefined) return null;
  if (!it.broken && typeof it.data?.["name"] === "string" && typeof it.data["description"] === "string") return it.data["name"];
  const name = /^[ \t]*name:(.*)$/im.exec(block);
  return name && /^[ \t]*description:/im.test(block) ? name[1]!.trim() : null;
}

const geminiRow: SkillRow = async (ctx, cwd, it, p) => {
  const D = "documented" as const;
  const src = skillTool("gemini-cli").source;
  if (p.holder !== cwd) return no(`${outsideStart(cwd, p.holder)}; Gemini CLI reads the start folder's skills only`, D, src);
  if (p.below.length > 1) return no("it's more than one folder down; Gemini CLI looks one folder deep", D, src);
  if (p.below.some((x) => x.startsWith("."))) return no("it's in a hidden folder, and Gemini CLI skips those", "tested", src);
  const name = geminiSkillName(it);
  if (name === null) return no("it needs a name and a description in frontmatter on line 1, and Gemini CLI skips a skill without both", D, src);
  if ((await geminiSettings(ctx.files, cwd)).disabled.includes(name.toLowerCase())) return no(`skills.disabled in ${dp(join(cwd, ".gemini/settings.json"))} names it`, "tested", src);
  const mine = GEMINI_ORDER.indexOf(p.folder);
  for (const r of rivals(ctx, it)) {
    if (r.at.holder !== cwd || r.at.below.length > 1 || geminiName(r.name) !== geminiName(name)) continue;
    const theirs = GEMINI_ORDER.indexOf(r.at.folder);
    if (theirs > mine) return no(`${dp(r.rel)} has the same name, and a skill in ${r.at.folder} replaces one in ${p.folder}`, D, DOC.geminiSkills);
    if (theirs === mine) return depends(`${dp(r.rel)} has the same name, and Gemini CLI keeps only the one it reads last`, D, DOC.geminiSkills);
  }
  return yes(`${LISTED}, ${GEMINI_TRUST}; it asks you before it uses one`, D, src);
};

/** A .toml command of Gemini CLI, for a session started in cwd, or null when the path isn't one. */
export function geminiCommand(rel: string, cwd: string): { holder: string; row: WhyRow } | null {
  const m = /^(?:(.*)\/)?\.gemini\/commands\/(.+)\.toml$/.exec(rel);
  if (!m) return null;
  const holder = m[1] ?? "";
  // FileCommandLoader.ts: folders become ":", other characters become "_", and a long part is cut.
  const name = m[2]!.split("/").map((s) => s.replace(/[^a-zA-Z0-9_.-]/g, "_")).map((s) => (s.length > 50 ? `${s.slice(0, 47)}...` : s)).join(":");
  const v = holder === cwd ? depends(`only when you type /${name}, ${GEMINI_TRUST}`, "documented", DOC.geminiCommands) : no(`${outsideStart(cwd, holder)}; Gemini CLI reads the start folder's commands only`, "documented", DOC.geminiCommands);
  return { holder, row: { tool: "gemini-cli", ...v } };
}

const cursorRow: SkillRow = async (ctx, cwd, it, p) => {
  const D = "documented" as const;
  const src = skillTool("grok-agents-window").source;
  if (within(cwd, p.holder) && p.holder !== cwd) return unknown(`${outsideStart(cwd, p.holder)}, and its docs don't cover that`);
  if (!within(p.holder, cwd)) return no(`it's in ${place(p.holder)}, outside the opened folder`, "assumed", src);
  if (it.broken) return unknown("its frontmatter doesn't parse, and its docs don't say what happens then");
  const folder = p.below[p.below.length - 1];
  if (!it.data || !text(it.data["name"]) || !text(it.data["description"])) return unknown("its docs require a name and a description, and don't say what happens without them");
  if (folder !== undefined && text(it.data["name"]) !== folder) return unknown(`its docs require the name to match the folder (${dp(folder)}), and don't say what happens when it doesn't`);
  if (on(it.data["disable-model-invocation"])) return depends("only when you pick it from the / menu; disable-model-invocation turns off automatic use", D, src);
  const patterns = patternList(it.data["paths"]);
  if (patterns.length) return patternVerdict(ctx, "it", patterns, [p.holder, ""], D, src);
  if (p.holder !== cwd) return later(`${LISTED.replace("when a session starts", `once it works with files in ${place(p.holder)}`)}`, D, src);
  return yes(LISTED, D, src);
};

const grokTuiRow: SkillRow = async (ctx, cwd, it, p) => {
  const D = "documented" as const;
  const src = skillTool("grok-tui").source;
  if (!within(cwd, p.holder)) return within(p.holder, cwd) ? unknown(`${outsideStart(cwd, p.holder)}, and its docs only cover the start folder and up`) : no(`${outsideStart(cwd, p.holder)}`, D, src);
  if (p.folder !== ".grok/skills" && p.holder !== cwd) return unknown(`${outsideStart(cwd, p.holder)}, and its docs don't say whether it looks there for ${p.folder}`);
  const git = await gitRootOf(ctx.files, cwd);
  if (git !== null && !within(p.holder, git)) return no(`it's above ${place(git)}, the repository root where it stops`, D, src);
  if (p.below.length > 1) return unknown("it's more than one folder down, and its docs don't cover that");
  if (it.broken) return unknown("its frontmatter doesn't parse, and its docs don't say what happens then");
  if (it.data && it.data["user-invocable"] !== undefined && it.data["user-invocable"] !== true && text(it.data["user-invocable"]) !== "true") return no("user-invocable: false hides it from the model too in the Terminal UI", D, src);
  if (it.data && on(it.data["disable-model-invocation"])) return depends("only when you type its / command; disable-model-invocation turns off automatic use", D, src);
  const patterns = it.data ? patternList(it.data["paths"]) : [];
  if (patterns.length) return patternVerdict(ctx, "it", patterns, [p.holder, ""], D, src);
  return yes(LISTED, D, src);
};

const copilotRow: SkillRow = async (ctx, cwd, it, p) => {
  const D = "documented" as const;
  const src = DOC.copilotCliRef;
  const git = await gitRootOf(ctx.files, cwd);
  if (p.holder !== cwd) {
    if (p.folder !== ".github/skills" || !within(cwd, p.holder)) return unknown(`${outsideStart(cwd, p.holder)}, and its docs don't cover that`);
    if (git === null || !within(p.holder, git)) return unknown(`${outsideStart(cwd, p.holder)}, and it only looks there inside one repository`);
  }
  if (p.below.length > 1) return unknown("it's more than one folder down, and its docs don't cover that");
  if (it.broken) return unknown("its frontmatter doesn't parse, and its docs don't say what happens then");
  if (!it.data || !text(it.data["name"]) || !text(it.data["description"])) return unknown("its docs require a name and a description, and don't say what happens without them");
  const mine = copilotRank(cwd, p);
  let twin: Verdict | null = null;
  // The winner first, so that's the one named.
  const same = rivals(ctx, it).filter((r) => r.name === text(it.data!["name"]) && copilotLooks(cwd, git, r.at));
  for (const r of same.sort((a, b) => (copilotRank(cwd, a.at) ?? Infinity) - (copilotRank(cwd, b.at) ?? Infinity) || 0)) {
    const theirs = copilotRank(cwd, r.at);
    if (mine !== null && theirs !== null && theirs < mine) return no(`${dp(r.rel)} has the same name, and Copilot takes ${r.at.holder === p.holder ? `${r.at.folder} before ${p.folder}` : "the start folder's skills first"}`, D, src);
    if (mine === null || theirs === null || theirs === mine) twin = depends(`${dp(r.rel)} has the same name, Copilot uses only one of them, and its docs don't say which`, D, src);
  }
  if (twin) return twin;
  if (on(it.data["disable-model-invocation"])) return depends("only when you type its / command; disable-model-invocation turns off automatic use", D, src);
  if (p.folder === ".copilot/skills") return yes(`${LISTED}, in Copilot CLI 1.0.129 and later once you've trusted the folder`, D, DOC.copilotCliChangelog);
  return yes(LISTED, D, src);
};

/** A command in .claude/commands, which Copilot takes as a skill named after the file. */
async function copilotCommand(ctx: LoadContext, cwd: string, it: Item): Promise<Verdict> {
  const D = "documented" as const;
  const src = DOC.copilotCliRef;
  const m = /^(?:(.*)\/)?\.claude\/commands\/(.+)\.md$/.exec(it.paths.find((p) => /(?:^|\/)\.claude\/commands\/.+\.md$/.test(p)) ?? "");
  if (!m) return unknown("its docs name only .md files in .claude/commands");
  const holder = m[1] ?? "";
  const name = m[2]!;
  if (holder !== cwd) return unknown(`${outsideStart(cwd, holder)}, and its docs don't cover that`);
  if (name.includes("/")) return unknown("it's in a subfolder of .claude/commands, and its docs don't cover that");
  if (it.broken) return unknown("its frontmatter doesn't parse, and its docs don't say what happens then");
  const git = await gitRootOf(ctx.files, cwd);
  const by = rivals(ctx, it).find((r) => r.name === name && copilotLooks(cwd, git, r.at));
  if (by) return no(`the skill ${dp(by.rel)} has the same name, and the skill wins`, D, src);
  if (it.data && on(it.data["disable-model-invocation"])) return depends("only when you type its / command; disable-model-invocation turns off automatic use", D, src);
  return yes("its name and any description when a session starts, the rest when it's used", D, src);
}

const COPILOT_AGENT = /^(?:(.*)\/)?(\.github|\.claude)\/agents\/(.+?)(?:\.agent)?\.md$/;

/** A custom agent in .github/agents or .claude/agents. */
export async function copilotAgent(ctx: LoadContext, cwd: string, rel: string, doc: Doc): Promise<Verdict> {
  const D = "documented" as const;
  const src = DOC.copilotCliRef;
  const it = itemOf(ctx, rel, doc);
  const git = await gitRootOf(ctx.files, cwd);
  const chain = chainTo(cwd).filter((d) => d === cwd || (git !== null && within(d, git))).reverse();
  // Every .github/agents folder comes before any .claude/agents one, and the nearest folder first within each.
  const rankOf = (holder: string, folder: string): number => (folder === ".github" ? 0 : chain.length) + chain.indexOf(holder);
  const mine = it.paths.map((p) => COPILOT_AGENT.exec(p)).filter((m) => m !== null);
  if (!mine.length) return unknown("its docs name only .md files in .github/agents and .claude/agents");
  const m = mine.find((x) => chain.includes(x[1] ?? "")) ?? mine[0]!;
  const holder = m[1] ?? "";
  if (!chain.includes(holder)) return within(cwd, holder) && git === null ? unknown(`${outsideStart(cwd, holder)}, and it only looks there inside one repository`) : no(`${outsideStart(cwd, holder)}; Copilot takes agents from the start folder up to the Git root`, D, src);
  if (it.broken) return unknown("its frontmatter doesn't parse, and its docs don't say what happens then");
  if (!it.data || !text(it.data["description"])) return unknown("its docs require a description, and don't say what happens without one");
  const own = rankOf(holder, m[2]!);
  const others = ctx.docs.flatMap((d) => {
    const o = d.file.root === ctx.sandbox.primary && d.file.real !== doc.file.real ? COPILOT_AGENT.exec(d.file.rel) : null;
    if (!o || o[3] !== m[3] || !chain.includes(o[1] ?? "")) return [];
    const x = itemOf(ctx, d.file.rel, d);
    return x.broken || !x.data || !text(x.data["description"]) ? [] : [{ d, o, theirs: rankOf(o[1] ?? "", o[2]!) }];
  });
  for (const { d, o, theirs } of others.sort((a, b) => a.theirs - b.theirs)) {
    if (theirs > own) break;
    if (theirs === own) return depends(`${dp(d.file.rel)} has the same ID (${dp(m[3]!)}), Copilot uses only one of them, and its docs don't say which`, D, src);
    return no(`${dp(d.file.rel)} has the same ID (${dp(m[3]!)}), and Copilot ${o[2] === m[2] ? "takes the one nearest the start folder" : "takes .github/agents before .claude/agents"}`, D, src);
  }
  if (text(it.data["target"])) return depends(`only in the product its target field names (${dp(text(it.data["target"]))})`, D, DOC.vscodeAgentsRef);
  if (off(it.data["infer"]) || on(it.data["disable-model-invocation"])) return depends("only when you pick this agent", D, src);
  return yes("its name and description when a session starts, the rest when it's used or you pick it", D, src);
}

const kiroRow: SkillRow = async (_ctx, cwd, it, p) => {
  const D = "documented" as const;
  if (p.holder !== cwd) return unknown(`${outsideStart(cwd, p.holder)}, and its docs only cover the opened folder`);
  if (p.below.length > 1) return unknown("it's more than one folder down, and its docs don't cover that");
  if (it.broken || !it.data || !text(it.data["name"]) || !text(it.data["description"]) || (p.below[0] !== undefined && text(it.data["name"]) !== p.below[0])) return unknown("its docs require a name that matches the folder and a description, and don't say what happens otherwise");
  if (p.folder === ".agents/skills") return depends("Kiro CLI 3.7.1 and later reads .agents/skills; the docs don't say so for the IDE", D, KIRO_SKILLS);
  return yes(`${LISTED}, except in a custom agent that doesn't list it`, D, KIRO_SKILLS);
};

const SKILL_ROWS: Partial<Record<ToolId, { folders: readonly string[]; row: SkillRow; else: Verdict }>> = {
  codex: { folders: skillTool("codex").folders, row: codexRow, else: no("Codex reads skills from .agents/skills and .codex/skills only", "documented", CODEX_ROOTS) },
  "gemini-cli": { folders: skillTool("gemini-cli").folders, row: geminiRow, else: no("Gemini CLI reads skills from .gemini/skills and .agents/skills only", "documented", skillTool("gemini-cli").source) },
  cursor: { folders: skillTool("grok-agents-window").folders, row: cursorRow, else: unknown("its docs list .agents/skills, .cursor/skills, .claude/skills and .codex/skills, and say nothing about this folder") },
  "grok-tui": { folders: skillTool("grok-tui").folders, row: grokTuiRow, else: unknown("its docs list .grok/skills and Claude Code's skills, and say nothing about this folder") },
  copilot: { folders: skillTool("copilot-cli").folders, row: copilotRow, else: unknown("its docs list .github/skills, .agents/skills, .claude/skills and .copilot/skills, and say nothing about this folder") },
  kiro: { folders: [".kiro/skills", ".agents/skills"], row: kiroRow, else: unknown("its docs list .kiro/skills and .agents/skills, and say nothing about this folder") },
};

/** What Codex and Gemini CLI read, going by the names in their source, for a file that is on neither list. */
export const ONLY_READS: Partial<Record<ToolId, Verdict>> = {
  codex: no("Codex reads AGENTS.md files, and skills in .agents/skills and .codex/skills", "documented", DOC.codexSource),
  "gemini-cli": no("Gemini CLI reads GEMINI.md, skills in .gemini/skills and .agents/skills, and its own files in .gemini", "documented", DOC.geminiDiscovery),
};

const RANK = { yes: 0, later: 1, "not-now": 2, depends: 3, unknown: 4, no: 5 } as const;

/** What one agent does with a SKILL.md, or with a Claude Code command or subagent. */
export async function itemVerdict(ctx: LoadContext, cwd: string, plan: LoadPlan, rel: string, doc: Doc): Promise<Verdict> {
  const it = itemOf(ctx, rel, doc);
  const kind = doc.kind.kind;
  if (plan.tool === "claude-code") return claudeItemRow(ctx, cwd, plan, it, kind === "claude-command" ? "command" : kind === "claude-agent" ? "subagent" : "skill");
  if (plan.tool === "copilot" && kind !== "skill") return kind === "claude-command" ? copilotCommand(ctx, cwd, it) : copilotAgent(ctx, cwd, rel, doc);
  const t = kind === "skill" ? SKILL_ROWS[plan.tool] : undefined;
  if (!t) return (kind === "skill" ? undefined : ONLY_READS[plan.tool]) ?? unknown("asitis has no doc or test that answers this");
  // One file can be reached through several folders: .agents/skills and .claude/skills linked together.
  let best: Verdict | null = null;
  for (const p of it.paths) {
    const at = skillPath(p);
    if (!at || !t.folders.includes(at.folder)) continue;
    const v = await t.row(ctx, cwd, it, at);
    if (best && RANK[best.answer] <= RANK[v.answer]) continue;
    best = p === rel || v.answer === "no" || v.answer === "unknown" ? v : { ...v, detail: `${v.detail}, through ${dp(p)}` };
  }
  if (!best && plan.tool === "codex" && it.paths.some((p) => skillPath(p)?.folder === ".github/skills" && skillPath(p)!.holder === cwd)) return depends("only when Codex runs inside VS Code, which also gives it .github/skills", "documented", DOC.vscodeSkillsRef);
  return best ?? t.else;
}

/** Why Codex wouldn't take this skill from .agents/skills in the same folder, or null when it would. */
export async function codexRefuses(ctx: LoadContext, rel: string, doc: Doc, holder: string, name: string): Promise<string | null> {
  // Still a link when the folder around it is reached through another one.
  if ((await ctx.files.list(path.posix.dirname(rel)))?.get(path.posix.basename(rel)) === "symlink") return CODEX_NO_LINK;
  const v = await codexRow(ctx, holder, itemOf(ctx, rel, doc), { holder, folder: ".agents/skills", below: [name], name: "SKILL.md" });
  return v.answer === "yes" || v.answer === "depends" ? null : v.detail;
}

/** Whether the skill's agents/openai.yaml keeps Codex from starting it by itself. */
export async function codexManual(ctx: LoadContext, doc: Doc): Promise<boolean> {
  const yaml = path.join(ctx.sandbox.primary.real, path.posix.dirname(doc.file.linkTarget ?? doc.file.rel), CODEX_SKILL_FILE);
  if ((await ctx.sandbox.probe(yaml, ctx.sandbox.primary.real).catch(() => null))?.state !== "ok") return false;
  const f = await ctx.sandbox.openAs("codex-skill", yaml).catch(() => null);
  return !!f && implicitInvocationOff(f.buf.toString("utf8"));
}
