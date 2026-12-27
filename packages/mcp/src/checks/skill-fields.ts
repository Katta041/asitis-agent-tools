// skill-field-ignored: disable-model-invocation on a SKILL.md that another tool loads from the same
// place and ignores. The field table and its sources are in skill-fields.ts.
//
// The other fields in that table are left alone on purpose. Losing argument-hint or allowed-tools costs
// a hint or an extra permission prompt; losing disable-model-invocation means a skill somebody marked
// "only when I ask" can run on its own.
//
// Who counts as loading the skill:
// - Codex: anything in .agents/skills or .codex/skills. .claude/skills only when it's the same file
//   through a symlink.
// - Gemini CLI: .gemini/skills. For .agents/skills it's only mentioned next to a Codex finding, and only
//   when the project has a .gemini folder or a GEMINI.md.
// - Cline: .cline/skills and .clinerules/skills. It also reads .claude/skills and .agents/skills, but
//   those count only when the project has a .clinerules or .cline folder. Otherwise every manual-only
//   Claude Code skill would get a warning about a tool nobody there uses.

import path from "node:path";
import { matchesAny } from "../config.js";
import type { Doc } from "../doc.js";
import { dp, pasteable } from "../escape.js";
import { inNotProjectFolder, inTestTree } from "../places.js";
import { CODEX_SKILL_FILE, setsImplicitInvocation } from "../policy/codex-skill.js";
import type { CheckContext, ProjectCheck } from "../project.js";
import { SKILL_FOLDERS, skillTool } from "../skill-fields.js";

const FIELD = "disable-model-invocation";
/** Codex drops a skill whose name is longer. */
const CODEX_NAME_MAX = 64;
/** Above this many skills with the same problem in one folder, one finding speaks for all of them. */
const GROUP_AT = 3;
const NAMES_SHOWN = 5;

/** The boolean spellings Claude Code accepts. */
const truthy = (v: unknown): boolean => v === true || v === 1 || (typeof v === "string" && /^(?:true|yes|on|1)$/i.test(v.trim()));

interface Place {
  /** Folder that holds the skills folder, "" for the root. */
  base: string;
  /** Skills folder as in SKILL_FOLDERS, ".agents/skills". */
  folder: string;
  /** Folders from the skills folder down to the skill, ["deploy"]. */
  below: string[];
}

const join = (...p: string[]): string => p.filter(Boolean).join("/");

/** The skills folder a SKILL.md path sits in, or null. */
function placeOf(rel: string): Place | null {
  const parts = rel.split("/").slice(0, -1);
  for (let i = 0; i + 2 < parts.length; i++) {
    const folder = `${parts[i]}/${parts[i + 1]}`;
    if (SKILL_FOLDERS.includes(folder)) return { base: parts.slice(0, i).join("/"), folder, below: parts.slice(i + 2) };
  }
  return null;
}

/** An example project, a fixture, or the copy another skill ships for its own users. */
const notLoadedHere = (base: string): boolean =>
  base !== "" && (inNotProjectFolder(`${base}/x`) || inTestTree(`${base}/x`) || base.split("/").some((p) => p === "skills" || p === "skill"));

/** Root-relative path of what is at rel, symlinks resolved, or null. */
async function realOf(ctx: CheckContext, rel: string): Promise<string | null> {
  const p = await ctx.sandbox.probe(path.join(ctx.sandbox.primary.real, rel), ctx.sandbox.primary.real).catch(() => null);
  return p?.state === "ok" && p.rel !== undefined ? p.rel.split(path.sep).join("/") : null;
}

/** Every skills folder this file is loaded from: its own path, and folders or skills symlinked to it. */
async function placesOf(ctx: CheckContext, doc: Doc): Promise<Place[]> {
  const real = doc.file.linkTarget ?? doc.file.rel;
  const out = new Map<string, Place>();
  const add = (p: Place | null): void => {
    if (p && !notLoadedHere(p.base)) out.set(join(p.base, p.folder), p);
  };
  add(placeOf(doc.file.rel));
  add(placeOf(real));
  // Links the walk followed from any other folder: .agents/skills -> ../tools/prompts.
  for (const a of ctx.walk ? [...ctx.walk.files, ...ctx.walk.aliases] : []) if (a.real === doc.file.real && a.root === doc.file.root) add(placeOf(a.rel));
  // skills/deploy/SKILL.md or .claude/skills/deploy/SKILL.md, with .agents/skills (or just
  // .agents/skills/deploy) a symlink to it.
  const parts = real.split("/");
  const at = parts.lastIndexOf("skills");
  if (at < 0 || parts.length - at !== 3) return [...out.values()];
  const base = parts.slice(0, at > 0 && parts[at - 1]!.startsWith(".") ? at - 1 : at).join("/");
  for (const folder of SKILL_FOLDERS) {
    if (out.has(join(base, folder))) continue;
    const name = parts[at + 1]!;
    if ((await realOf(ctx, join(base, folder, name, "SKILL.md"))) === real) add({ base, folder, below: [name] });
  }
  return [...out.values()];
}

/** Whether agents/openai.yaml decides about implicit invocation. "unknown" when it can't be read. */
async function codexPolicy(ctx: CheckContext, dir: string): Promise<"set" | "no-policy" | "no-file" | "unknown"> {
  const rel = join(dir, CODEX_SKILL_FILE);
  const probe = await ctx.sandbox.probe(path.join(ctx.sandbox.primary.real, rel), ctx.sandbox.primary.real).catch(() => null);
  if (probe?.state === "missing") return "no-file";
  if (probe?.state !== "ok") return "unknown";
  const f = await ctx.sandbox.openAs("codex-skill", path.join(ctx.sandbox.primary.real, rel)).catch(() => null);
  if (!f) return "unknown";
  return setsImplicitInvocation(f.buf.toString("utf8")) ? "set" : "no-policy";
}

interface Hit {
  doc: Doc;
  name: string;
  /** Skills folder for the message and for grouping. */
  folder: string;
  kind: "codex" | "cline" | "gemini";
  /** Codex only: the file to create or edit. */
  yaml?: { rel: string; exists: boolean };
  /** Other tools that ignore the field here too. */
  also: string[];
}

async function check(ctx: CheckContext): Promise<void> {
  const uses = new Map<string, Promise<boolean>>();
  /** Whether the project keeps one of these files, next to the skills folder or at the root. */
  const has = (base: string, names: readonly string[]): Promise<boolean> => {
    const k = `${base}\0${names.join("\0")}`;
    let v = uses.get(k);
    if (!v) {
      v = (async () => {
        for (const b of new Set([base, ""])) for (const n of names) if (await realOf(ctx, join(b, n))) return true;
        return false;
      })();
      uses.set(k, v);
    }
    return v;
  };

  const codex = skillTool("codex");
  const gemini = skillTool("gemini-cli");
  const cline = skillTool("cline");
  const hits: Hit[] = [];
  for (const doc of ctx.docs) {
    if (ctx.deadline.expired) break;
    if (doc.kind.kind !== "skill" || doc.file.root !== ctx.sandbox.primary) continue;
    const data = doc.frontmatter.data;
    if (!data || !truthy(data[FIELD])) continue;
    // Without a description none of the three lists the skill for the model.
    if (typeof data["description"] !== "string" || !data["description"].trim()) continue;
    const dir = path.posix.dirname(doc.file.linkTarget ?? doc.file.rel);
    const name = typeof data["name"] === "string" && data["name"].trim() ? data["name"].trim() : path.posix.basename(dir);
    const places = await placesOf(ctx, doc);

    // Codex walks the whole skills folder but not hidden folders inside it.
    const inCodex = [...name].length > CODEX_NAME_MAX ? undefined : places.find((p) => codex.folders.includes(p.folder) && !p.below.some((d) => d.startsWith(".")));
    const policy = inCodex ? await codexPolicy(ctx, dir) : "unknown";
    // Gemini CLI and Cline look one folder deep.
    const flat = places.filter((p) => p.below.length === 1);
    let inCline: Place | undefined;
    for (const p of flat) if (cline.folders.includes(p.folder) && (p.folder.startsWith(".cline") || (await has(p.base, [".clinerules", ".cline"])))) inCline ??= p;
    // disabled: true (or enabled: false) turns the skill off in Cline.
    if (truthy(data["disabled"]) || data["enabled"] === false) inCline = undefined;
    let inGemini: Place | undefined;
    for (const p of flat) if (gemini.folders.includes(p.folder) && (p.folder === ".gemini/skills" || (await has(p.base, [".gemini", "GEMINI.md"])))) inGemini ??= p;

    const at = (p: Place): string => join(p.base, p.folder);
    if (inCodex && (policy === "no-file" || policy === "no-policy")) {
      hits.push({
        doc, name, folder: at(inCodex), kind: "codex",
        yaml: { rel: join(dir, CODEX_SKILL_FILE), exists: policy === "no-policy" },
        also: [...(inCline ? ["Cline"] : []), ...(inGemini ? ["Gemini CLI (which asks you before it activates one)"] : [])],
      });
    } else if (inCline) hits.push({ doc, name, folder: at(inCline), kind: "cline", also: [] });
    else if (inGemini?.folder === ".gemini/skills") hits.push({ doc, name, folder: at(inGemini), kind: "gemini", also: [] });
  }
  for (const g of group(ctx, hits)) report(ctx, g);
}

/** One group per finding: the hit it is reported on, then the ones it also speaks for. */
function group(ctx: CheckContext, hits: readonly Hit[]): Hit[][] {
  const out: Hit[][] = [];
  const byFolder = new Map<string, Hit[]>();
  for (const h of hits) {
    // A skill with its own suppression or ignore entry must not hide the others, so it stands alone.
    const own = h.doc.text.includes("asitis-disable") || matchesAny(ctx.config?.ignore ?? [], h.doc.file.rel) || (ctx.config?.overrides ?? []).some((o) => matchesAny(o.files, h.doc.file.rel));
    if (own) {
      out.push([h]);
      continue;
    }
    const k = `${h.kind}\0${h.folder}\0${h.also.join()}`;
    const g = byFolder.get(k);
    if (g) g.push(h);
    else byFolder.set(k, [h]);
  }
  for (const g of byFolder.values()) {
    g.sort((a, b) => (a.doc.file.rel < b.doc.file.rel ? -1 : 1));
    if (g.length > GROUP_AT) out.push(g);
    else for (const h of g) out.push([h]);
  }
  return out;
}

function report(ctx: CheckContext, g: readonly Hit[]): void {
  const h = g[0]!;
  const rest = g.slice(1);
  const also = h.also.length ? `. ${h.also.join(" and ")} ${h.also.length > 1 ? "ignore" : "ignores"} it here too` : "";
  let what: string;
  if (h.kind === "codex") {
    const fix = h.yaml!.exists
      ? `Codex takes this from ${dp(h.yaml!.rel)}, which doesn't set it. Set policy.allow_implicit_invocation to false there`
      : `Codex takes this from its own file: create ${dp(h.yaml!.rel)} with the line policy: {allow_implicit_invocation: false}`;
    what = `Codex also loads skills from ${dp(h.folder)} and doesn't read ${FIELD}, so it can still run this skill without being asked (tested with Codex 0.180.0). ${fix}${also}`;
  } else if (h.kind === "cline") {
    what = `Cline also loads skills from ${dp(h.folder)} and doesn't read ${FIELD}, so it can still run this skill without being asked (tested with @cline/core 0.2.3). Cline has no manual-only setting; to keep it from using the skill at all, turn the skill off in Cline, which writes disabled: true here`;
  } else {
    what = `Gemini CLI doesn't read ${FIELD}, so it still offers this skill to the model, though it asks you before activating it. It has no manual-only setting; to turn the skill off there, run gemini skills disable${pasteable(h.name) ? ` ${h.name}` : ""} --scope workspace${pasteable(h.name) ? "" : " with its name"}`;
  }
  const names = rest.slice(0, NAMES_SHOWN).map((x) => dp(x.name)).join(", ");
  const more = rest.length ? `. ${rest.length} more skills in ${dp(h.folder)} have the same problem, listed here once: ${names}${rest.length > NAMES_SHOWN ? ` and ${rest.length - NAMES_SHOWN} more` : ""}` : "";
  ctx.report(h.doc.path, {
    severity: h.kind === "gemini" ? "info" : "warning",
    rule: "skill-field-ignored",
    message: `${what}${more}`,
    line: h.doc.frontmatter.keyLines[FIELD] ?? 1,
    // The group's names are in the fingerprint, so a baseline doesn't cover a skill added later.
    fingerprintText: `skill-field-ignored:${h.kind}:${g.map((x) => x.doc.file.rel).join("|")}`,
  });
}

export const SKILL_FIELDS_CHECK: ProjectCheck = { id: "skill-fields", ready: true, run: check };
