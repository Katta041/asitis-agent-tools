// Finds the file asitis why was asked about, spelled the way it is on disk, or says what is close to it.

import path from "node:path";
import { dp } from "../escape.js";
import { classify, isSteering } from "../kinds.js";
import { policyRefusal, UserError } from "../paths.js";
import type { LoadContext } from "./context.js";
import { dirOf, join } from "./files.js";
import type { Target } from "./why.js";

/** The path is a folder, or there is nothing there. */
export class MissingTarget extends UserError {
  constructor(message: string, readonly folder: { skill: boolean } | null = null) {
    super(message);
  }
}

const NEAR = 3;

/** The path with each part spelled as its folder lists it, so CLAUDE.MD on a Mac shows as CLAUDE.md. */
async function onDisk(ctx: LoadContext, rel: string): Promise<string> {
  let at = "";
  for (const part of rel.split("/")) {
    const names = await ctx.files.list(at);
    const nfc = (s: string): string => s.normalize("NFC").toLowerCase();
    const found = !names || names.has(part) ? part : ([...names.keys()].find((x) => nfc(x) === nfc(part)) ?? part);
    at = join(at, found);
  }
  return at;
}

/** Edits between two names, up to 2 (3 stands for more). Names are capped, so this stays small. */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2 || a.length > 80) return 3;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return Math.min(row[b.length]!, 3);
}

/** Files that may be the one meant: the same name in another case or folder, else a steering file one or two letters off. */
function near(ctx: LoadContext, rel: string): string[] {
  const names = new Set([...(ctx.names ?? []), ...ctx.docs.filter((d) => d.file.root === ctx.sandbox.primary).map((d) => d.file.rel)]);
  const base = path.posix.basename(rel).toLowerCase();
  const whole = rel.toLowerCase();
  const same: string[] = [];
  const close: string[] = [];
  const steering = new Set(ctx.docs.map((d) => d.file.rel));
  for (const n of names) {
    const b = path.posix.basename(n).toLowerCase();
    if (b === base) same.push(n);
    else if (steering.has(n) && distance(b, base) <= (base.length < 9 ? 1 : 2)) close.push(n);
  }
  // SKILL.md is everywhere: only the ones whose folder is close too.
  const folder = path.posix.basename(dirOf(rel)).toLowerCase();
  const pool = same.length ? (base === "skill.md" ? same.filter((n) => distance(path.posix.basename(dirOf(n)).toLowerCase(), folder) <= 2) : same) : close;
  const rank = (n: string): number => (n.toLowerCase() === whole ? 0 : 1);
  return pool.sort((a, b) => rank(a) - rank(b) || a.split("/").length - b.split("/").length || (a < b ? -1 : 1)).slice(0, NEAR);
}

export async function whyTarget(ctx: LoadContext, given: string): Promise<Target> {
  const { sandbox, files } = ctx;
  if (!given) throw new MissingTarget("a folder", { skill: false });
  let real: string;
  try {
    real = (await sandbox.resolveReal(files.abs(given))).real;
  } catch (e) {
    if (e instanceof UserError && /symlink that resolves outside/.test(e.message) && path.posix.basename(given) === "GEMINI.md") throw new MissingTarget("a symlink that points outside the root folder, so asitis doesn't read it; pass a --root that holds both. Gemini CLI follows such a link and loads the file");
    if (!(e instanceof UserError)) throw e;
    if (/symlink that resolves outside/.test(e.message)) throw new MissingTarget(`a symlink that points outside the root folder, so asitis doesn't read it; pass a --root that holds both${/(?:^|\/)AGENTS(?:\.override)?\.md$/.test(given) ? ". Codex follows such a link and loads the file" : ""}`);
    if (/^Symlink loop/.test(e.message)) throw new MissingTarget("a symlink that points back to itself");
    if (!/^File not found/.test(e.message)) throw e;
    if (await files.hasEntry(dirOf(given), path.posix.basename(given))) throw new MissingTarget("a symlink to a file that isn't there");
    const like = near(ctx, given).map(dp);
    throw new MissingTarget(`file not found${like.length ? `; did you mean ${like.length > 1 ? `${like.slice(0, -1).join(", ")} or ${like[like.length - 1]}` : like[0]}?` : ""}`);
  }
  const rel = await onDisk(ctx, given);
  if ((await files.list(rel)) !== null) throw new MissingTarget("a folder", { skill: await files.hasFile(rel, "SKILL.md") });
  let doc = ctx.docs.find((d) => d.file.rel === rel && d.file.root === sandbox.primary) ?? null;
  if (!doc && policyRefusal(rel) === null) {
    doc = await files.doc(rel);
    // In a folder the walk leaves out (dist, vendor): put it in the list, so the plans see it too.
    if (doc && isSteering(classify(rel).kind) && !ctx.docs.some((d) => d.file.real === real)) {
      ctx.docs.push(doc);
      ctx.names?.push(rel);
    }
  }
  return { rel, real: doc?.file.real ?? real, doc };
}
