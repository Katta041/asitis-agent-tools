// What the @imports of a GEMINI.md bring in, by Gemini CLI's rules. claude.ts and copilot.ts use expandImports in
// files.ts, whose rules are different ones.
//
// memoryImportProcessor.ts at v0.74.1, checked in runs of Gemini CLI 0.74.1 (gemini -p, macOS, 31 December 2026):
// - a file is sent once for every import that names it, not once per session. Only a file already open above it in
//   the same chain is skipped, and the GEMINI.md itself isn't on that list the first time;
// - five levels deep. The whole file is sent, HTML comments and frontmatter too;
// - a path counts from the folder the importing file was reached in, not from where a link really leads;
// - nothing outside the nearest folder with .git at or above the GEMINI.md loads, or outside its own folder when
//   there's no Git repository. Links are resolved before that check;
// - with context.importFormat "flat", at launch: each file once per GEMINI.md, at any depth.

import { existsSync } from "node:fs";
import path from "node:path";
import { analyse, type Doc } from "../doc.js";
import type { Deadline } from "../discover.js";
import { dp } from "../escape.js";
import { geminiImports, type GeminiRef } from "../gemini-scan.js";
import { VENDOR } from "../limits.js";
import { policyRefusal, UserError, type Sandbox } from "../paths.js";
import { GEMINI_DEFAULTS } from "../policy/gemini-settings.js";
import { importIsSurelyFile } from "../scan.js";
import { tokensFromBytes } from "../tokens.js";
import { couldHoldImports } from "./could-import.js";
import { dirOf, docTokens, join, parentOf, type FileIndex, type ImportHit } from "./files.js";

/** Imports listed per file, per instruction file and per plan. Repeats count, so a few small files can ask for millions. */
const MAX_PER_FILE = 200;
export const MAX_PER_TOP = 1000;
export const MAX_PER_PLAN = 5000;

/**
 * Where Gemini CLI stops: the nearest folder at or above one with a marker in it (.git unless a setting says
 * otherwise). `beyond` when that's above the folder asitis was given, or can't be known from inside it.
 */
export interface Edge {
  dir: string;
  beyond?: "above" | "unseen";
  /** No marker anywhere, so it's the folder itself. */
  none?: true;
}

/** Where a .git sits, by name only: in the root folder, above it, or nowhere. Node's permission model may forbid looking. */
function gitFrom(root: string): "here" | "above" | "none" | "unseen" {
  try {
    for (let d = root, i = 0; i < 64; i++) {
      if (existsSync(path.join(d, ".git"))) return i ? "above" : "here";
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
  } catch {
    return "unseen";
  }
  return "none";
}

const looked = new WeakMap<FileIndex, ReturnType<typeof gitFrom>>();

export async function edgeOf(files: FileIndex, dir: string, markers: readonly string[]): Promise<Edge> {
  if (!markers.length) return { dir, none: true };
  for (let d: string | null = dir; d !== null; d = parentOf(d)) for (const m of markers) if (await files.hasEntry(join(d, dirOf(m)), path.posix.basename(m))) return { dir: d };
  let at: ReturnType<typeof gitFrom> = "none";
  if (markers.includes(".git")) looked.set(files, (at = looked.get(files) ?? gitFrom(files.sandbox.primary.real)));
  // A settings file in the project doesn't get to ask which other names exist above it.
  if ((at === "none" || at === "above") && markers.some((m) => m !== ".git")) return { dir: "", beyond: "unseen" };
  if (at === "here") return { dir: "" };
  return at === "none" ? { dir, none: true } : { dir: "", beyond: at };
}

/** Where an import leads, before anything is opened. */
interface Found {
  ref: GeminiRef;
  /** Root-relative, by name: links not resolved. */
  rel?: string;
  state: "file" | "folder" | "missing" | "outside" | "refused";
  real?: string;
  size?: number;
}

/** Resolves and expands Gemini CLI's imports, each file read and looked up once. One per call. */
export class GeminiImports {
  private readonly probes = new Map<string, Awaited<ReturnType<Sandbox["probe"]>>>();
  private readonly lists = new Map<string, { hits: Found[]; more: number }>();
  private readonly docs = new Map<string, Doc | string>();
  private readonly edges = new Map<string, string>();
  private left = MAX_PER_PLAN;
  /** Instruction files whose imports were cut off. */
  readonly cut: string[] = [];

  constructor(
    private readonly files: FileIndex,
    private readonly deadline?: Deadline,
  ) {}

  /** The root-relative path an import names, or null when it's written to lead out of the project. */
  target(dir: string, raw: string): string | null {
    const lex = this.files.sandbox.lexical(raw, this.files.abs(dir));
    return lex && lex.root === this.files.sandbox.primary ? (lex.rel === "." ? "" : lex.rel) : null;
  }

  async look(rel: string): Promise<Awaited<ReturnType<Sandbox["probe"]>>> {
    let p = this.probes.get(rel);
    if (!p) this.probes.set(rel, (p = await this.files.sandbox.probe(this.files.abs(rel), this.files.sandbox.primary.real).catch(() => ({ state: "missing" as const }))));
    return p;
  }

  /** Whether a real path is inside the folder imports may come from. */
  private async inside(real: string, edge: Edge): Promise<boolean> {
    let at = this.edges.get(edge.dir);
    if (at === undefined) this.edges.set(edge.dir, (at = edge.dir ? ((await this.look(edge.dir)).real ?? this.files.abs(edge.dir)) : this.files.sandbox.primary.real));
    const r = path.relative(at, real);
    return r === "" || (r !== ".." && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
  }

  /** One import of a file reached in `dir`. */
  async find(ref: GeminiRef, dir: string, edge: Edge): Promise<Found> {
    const out = { ref, state: edge.beyond ? ("outside" as const) : ("refused" as const) };
    let rel: string | null;
    try {
      rel = this.target(dir, ref.raw);
    } catch {
      return { ref, state: "missing" };
    }
    if (rel === null) return out;
    const p = await this.look(rel);
    if (p.state === "outside") return { ...out, rel };
    if (p.state !== "ok" || !p.real) return { ref, rel, state: "missing" };
    if (!(await this.inside(p.real, edge))) return { ref, rel, state: "refused", real: p.real };
    return { ref, rel, state: p.file ? "file" : "folder", real: p.real, size: p.size ?? 0 };
  }

  /** The imports of one file worth listing: the ones that load, and the ones their author surely meant to. */
  private async list(doc: Doc, rel: string, edge: Edge): Promise<{ hits: Found[]; more: number }> {
    const key = `${edge.dir}\0${rel}`;
    const known = this.lists.get(key);
    if (known) return known;
    const refs = geminiImports(doc);
    const out: { hits: Found[]; more: number } = { hits: [], more: 0 };
    for (const [i, ref] of refs.entries()) {
      if (this.deadline?.expired) break;
      if (out.hits.length >= MAX_PER_FILE) {
        out.more = refs.length - i;
        break;
      }
      const f = await this.find(ref, dirOf(rel), edge);
      // "@next/rspack-core" or "@user" that names no file is text to the reader, and so is a path in a comment.
      if (f.state === "folder" || (f.state !== "file" && (ref.where || !importIsSurelyFile(ref)))) continue;
      out.hits.push(f);
    }
    this.lists.set(key, out);
    return out;
  }

  private async open(real: string): Promise<Doc | string> {
    let d = this.docs.get(real);
    if (d === undefined) {
      const known = this.files.byReal.get(real);
      try {
        if (known) d = known;
        else {
          const f = await this.files.sandbox.open(real);
          d = analyse(f, this.files.sandbox.displayFile(f));
          this.files.byReal.set(real, d);
        }
      } catch (e) {
        d = e instanceof UserError ? e.message : "could not be read";
      }
      this.docs.set(real, d);
    }
    return d;
  }

  /** Everything one instruction file brings in, in the order it's sent. */
  async expand(top: Doc, edge: Edge, flat = false): Promise<ImportHit[]> {
    const out: ImportHit[] = [];
    const sandbox = this.files.sandbox;
    const sent = new Set<string>();
    let room = Math.min(MAX_PER_TOP, this.left);
    const visit = async (doc: Doc, rel: string, depth: number, chain: ReadonlySet<string>, via: string[]): Promise<void> => {
      if (!flat && depth > VENDOR.geminiImportMaxDepth) return;
      const { hits, more } = await this.list(doc, rel, edge);
      for (const f of hits) {
        if (room < 0 || this.deadline?.expired) return;
        const { ref } = f;
        if (f.rel !== undefined && f.state === "file" && chain.has(f.rel)) continue;
        if (room-- === 0) {
          const most = this.left < MAX_PER_TOP ? "the listing limit" : `the first ${MAX_PER_TOP.toLocaleString("en-US")}`;
          out.push({ path: `More imports under ${top.path}, past ${most}`, note: "not listed or counted", tokens: 0, depth, overflow: true, via });
          this.cut.push(top.path);
          return;
        }
        const written = ref.raw.length > 200 ? `${ref.raw.slice(0, 200)}...` : ref.raw;
        if (f.state !== "file" || !f.real || f.rel === undefined) {
          const missing = f.state === "missing";
          // "@guide.md." names no file, and guide.md is there.
          const meant = missing && ref.path !== ref.raw ? await this.find({ ...ref, raw: ref.path }, dirOf(rel), edge) : null;
          if (meant?.state === "file") out.push({ path: `@${written}`, tokens: 0, note: "not loaded as written (see lint_steering), not counted", depth, via });
          else
            out.push({
              path: `@${ref.path.length > 200 ? `${ref.path.slice(0, 200)}...` : ref.path}`,
              tokens: 0,
              note: missing ? "missing, not counted" : f.state === "refused" ? `outside ${place(edge.dir)}, the folder Gemini CLI takes this file's imports from, not counted` : "outside the allowed folder, not counted",
              depth,
              via,
              ...(missing ? { missingFrom: { path: doc.path, line: ref.line } } : {}),
            });
          continue;
        }
        const shown = sandbox.display(f.real).replace(/\\/g, "/");
        const again = sent.has(f.real);
        sent.add(f.real);
        const tail = `${ref.where && ref.where !== "quotes" ? `; it's in ${ref.where}, and Gemini CLI reads it anyway` : ""}${again ? "; sent again" : ""}`;
        const within = flat ? (chain as Set<string>).add(f.rel) : new Set([...chain, f.rel]);
        const refusal = policyRefusal(shown);
        if (refusal) {
          const secret = /\.env|settings/i.test(path.posix.basename(shown));
          const more = (flat || depth < VENDOR.geminiImportMaxDepth) && couldHoldImports(shown, { file: true, size: f.size ?? 0 });
          out.push({ path: shown, tokens: tokensFromBytes(f.size ?? 0), note: `${secret ? "WARNING: a secrets or settings file is imported into context; estimated from size, not read" : "not markdown; estimated from file size, not read"}${tail}`, depth, via, ...(more ? { unread: true as const } : {}), rel: shown });
          continue;
        }
        const child = await this.open(f.real);
        if (typeof child === "string") {
          out.push({ path: shown, tokens: 0, note: child, depth, via, rel: shown });
          continue;
        }
        out.push({ path: shown, tokens: docTokens(child), note: `${depth === 1 ? "imported" : `imported, ${depth} hops deep`}${tail}`, depth, via, doc: child, rel: shown });
        await visit(child, f.rel, depth + 1, within, [...via, shown]);
      }
      if (more && room >= 0) out.push({ path: `${more.toLocaleString("en-US")} more imports in ${doc.path}`, note: "not listed or counted", tokens: 0, depth, overflow: true, via });
    };
    await visit(top, top.file.rel, 1, new Set(), [top.path]);
    this.left -= out.length;
    return out;
  }
}

const place = (dir: string): string => (dir ? dp(dir) : "the project");

/** The imports of one GEMINI.md on its own, for budget <file>. */
export async function geminiFileImports(files: FileIndex, doc: Doc, deadline?: Deadline): Promise<ImportHit[]> {
  return new GeminiImports(files, deadline).expand(doc, await edgeOf(files, dirOf(doc.file.rel), GEMINI_DEFAULTS.markers));
}
