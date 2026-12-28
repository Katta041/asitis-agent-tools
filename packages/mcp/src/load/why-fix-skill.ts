// What keeps asitis why from suggesting a fix, and the fix for a skill one agent doesn't look for: link its folder into that agent's own.
//
// Only a link, never a copy: a copy breaks the skill's paths that lead out of its folder (../shared.md),
// and then there are two to keep the same. And only when the other agent treats the skill as safely as the
// first. Codex takes the name and the description from SKILL.md and nothing else (skill-fields.ts), so a
// skill that must be started by hand, runs in a fork or is guarded by a hook would lose that. Claude Code
// doesn't read agents/openai.yaml, and does act on allowed-tools and hooks that Codex ignored.

import type { Doc } from "../doc.js";
import { dp } from "../escape.js";
import { submodulesOf } from "../lint.js";
import { inProjectTemplate, inTestTree, notProjectInstructions } from "../places.js";
import { gitignored } from "../refs.js";
import type { LoadContext } from "./context.js";
import { claudeOf, dirOf, join } from "./files.js";
import { codexManual, codexRefuses, on } from "./why-items.js";

export interface SkillFix {
  fix?: string;
  /** Why there is no fix, or nothing when there's no need to say. */
  note?: string;
}

type Data = Record<string, unknown>;
const set = (v: unknown): boolean => v !== undefined && v !== null && v !== "" && v !== false;

/** What Codex ignores in this skill that keeps it in check, as the end of "Codex ignores ...", or null. */
function codexDrops(d: Data): string | null {
  if (on(d["disable-model-invocation"])) return "disable-model-invocation, so it could start this skill by itself";
  if (typeof d["context"] === "string" && d["context"].trim() === "fork") return "context: fork, so the skill would run in the main conversation";
  if (set(d["hooks"])) return "hooks, so whatever they check wouldn't be checked";
  if (set(d["disallowed-tools"])) return "disallowed-tools, so the skill could use them";
  return null;
}

/** `to` is the folder the skill would be linked at, in the folder of the agent that doesn't have it. */
export async function linkSkill(ctx: LoadContext, rel: string, doc: Doc, holder: string, to: string): Promise<SkillFix> {
  const from = dirOf(rel);
  const claude = /(?:^|\/)\.claude\/skills\/[^/]+$/.test(to);
  const who = claude ? "Claude Code" : "Codex";
  const none = (why: string): SkillFix => ({ note: `No fix to suggest for ${who}: ${why}.` });
  const data = claudeOf(doc).data;
  let also = "";
  if (claude) {
    if ((await codexManual(ctx, doc)) && !on(data["disable-model-invocation"])) return none("Claude Code doesn't read agents/openai.yaml, which keeps Codex from starting this skill by itself, so it could");
    for (const k of ["allowed-tools", "hooks"]) if (set(data[k])) return none(`Claude Code would act on its ${k}, which Codex ignores`);
  } else {
    const refused = await codexRefuses(ctx, rel, doc, holder, to.slice(to.lastIndexOf("/") + 1));
    if (refused) return none(`it wouldn't load there, since ${refused}`);
    const drops = codexDrops(data);
    if (drops && !(on(data["disable-model-invocation"]) && data["context"] !== "fork" && !set(data["hooks"]) && !set(data["disallowed-tools"]) && (await codexManual(ctx, doc)))) return none(`Codex ignores ${drops}`);
    if (set(data["paths"])) also = ". Codex ignores its paths, so there it's offered whatever files you work on";
  }
  for (const f of [to, from]) if (await gitignored(ctx.sandbox, new Set(), join(f, "SKILL.md")) || (await gitignored(ctx.sandbox, new Set(), f))) {
    also += `. Git ignores ${dp(f)}, so this only helps this checkout`;
    break;
  }
  return { fix: `for ${who}, make ${dp(to)} a symlink to ${dp(from)}${also}` };
}

/** Folders of code from elsewhere, where a CLAUDE.md would be lost with the next update. */
const VENDORED = /(?:^|\/)(?:vendor|third[_-]?party|node_modules|bower_components|external|extern)\//i;

/** Why a CLAUDE.md in this file's folder isn't one to add, or null. Lint is quiet in templates and fixtures too (places.ts). */
export async function notYours(ctx: LoadContext, rel: string): Promise<string | null> {
  const dir = dirOf(rel);
  for (const s of await submodulesOf(ctx.sandbox)) if (dir === s || dir.startsWith(`${s}/`)) return `${dp(s)} is a Git submodule, so a CLAUDE.md there belongs in its own repository`;
  for (let d = dir; d; d = dirOf(d)) if (await ctx.files.hasEntry(d, ".git")) return `${dp(d)} is a Git repository of its own, so a CLAUDE.md there belongs in that one`;
  if (VENDORED.test(rel)) return `${dp(dir)} looks like code from another project`;
  if (notProjectInstructions(rel) || inProjectTemplate(rel) || inTestTree(rel)) return `${dp(dir)} looks like a template, an example or a test fixture`;
  return null;
}

/** Files that hold no paths. */
const NO_PATHS = /(?:^|\/)(?:LICEN[CS]E(?:\.txt)?|[^/]+\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|otf))$/i;

/**
 * Why moving this skill's folder one level up isn't safe to suggest, or null. Its markdown is searched for
 * paths that lead out of it. Scripts are only read with --include skills, so with one there it can't tell.
 */
export async function whyNotMove(ctx: LoadContext, folder: string): Promise<string | null> {
  if (ctx.names === null || (ctx.walk.skippedDirs ?? []).some((d) => d.startsWith(`${folder}/`))) return `asitis couldn't list every file in ${dp(folder)}, and moving it could break paths that lead out of it`;
  const inside = ctx.names.filter((n) => n.startsWith(`${folder}/`) && !NO_PATHS.test(n));
  const closed: string[] = [];
  for (const n of inside) {
    const doc = n.toLowerCase().endsWith(".md") ? (ctx.files.byRel.get(n) ?? (await ctx.files.doc(n))) : null;
    if (!doc) closed.push(n);
    else if (/\.\.[\\/]/.test(doc.text)) return `${dp(n)} has a path with ../ in it, which would break if the folder moved`;
  }
  if (!closed.length) return null;
  return `${dp(closed[0]!)}${closed.length > 1 ? ` and ${closed.length - 1} more` : ""} in that folder ${closed.length > 1 ? "aren't" : "isn't"} read here, and a path in ${closed.length > 1 ? "them" : "it"} that leads out of the folder would break if it moved`;
}
