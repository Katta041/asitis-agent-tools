// broken-import and import-outside-root for a GEMINI.md, by the rules Gemini CLI has for imports (gemini-scan.ts and
// load/gemini-imports.ts). lint.ts does the same for the files Claude Code reads.
//
// Three things are worth a finding: an import of a file that isn't there, one from outside the folder Gemini CLI
// takes imports from, and one written so that Gemini CLI doesn't read it although the file exists. An import that is
// only seen by Gemini CLI (in a comment, a code block or quotes) and leads nowhere is left alone: nobody misses it.

import path from "node:path";
import { analyse, type Doc } from "../doc.js";
import { dp, q } from "../escape.js";
import { geminiImports, type GeminiRef } from "../gemini-scan.js";
import { VENDOR } from "../limits.js";
import { HEADING, IMPORT_KINDS, IMPORT_PLACEHOLDER, IMPORTED_TEXT, NPM_SUBPATH, oneUpTooMany, optionalImport, optionalMessage, TS_ALIAS, type Severity } from "../lint.js";
import { policyRefusal, type Sandbox } from "../paths.js";
import { GEMINI_DEFAULTS } from "../policy/gemini-settings.js";
import { extractImports, importIsSurelyFile, type ImportRef } from "../scan.js";
import { edgeOf, GeminiImports, type Edge } from "../load/gemini-imports.js";
import { dirOf, FileIndex } from "../load/files.js";

interface Findings {
  add(severity: Severity, rule: string, message: string, line?: number): void;
}

const LIVE = "(checked in Gemini CLI 0.74.1)";
/** Imported files opened per GEMINI.md. */
const MAX_CHAIN_FILES = 100;

export async function checkGeminiImports(doc: Doc, sandbox: Sandbox, c: Findings): Promise<void> {
  // A second --root holds memory files, and Gemini CLI has none.
  if (doc.file.root.extra) return;
  const refs = geminiImports(doc);
  const written = extractImports(doc.lines, doc.fence, doc.frontmatter.present ? doc.frontmatter.endLine : -1);
  if (!refs.length && !written.length) return;
  const files = new FileIndex(sandbox, [doc]);
  const imports = new GeminiImports(files);
  const dir = dirOf(doc.file.rel);
  const edge = await edgeOf(files, dir, GEMINI_DEFAULTS.markers);
  const missed = await notRead(doc, dir, refs, written, imports, edge, c);
  const tops: Array<{ ref: GeminiRef; rel: string; real: string }> = [];
  for (const ref of refs) {
    if (missed.has(ref.at)) continue;
    const f = await imports.find(ref, dir, edge);
    if (f.state === "file") tops.push({ ref, rel: f.rel!, real: f.real! });
    if (f.state === "file" || f.state === "folder" || ref.where || notAPath(ref, doc)) continue;
    if (f.state === "missing") {
      if ((await imports.find({ ...ref, raw: ref.path }, dir, edge)).state === "file") c.add("warning", "broken-import", `${q("@" + ref.raw, 200)} is not loaded: ${extra(ref.raw, ref.path)}`, ref.line);
      else await missing(ref, doc, dir, sandbox, c);
      continue;
    }
    const slip = f.state === "outside" || f.rel === undefined ? await oneUpTooMany(ref.path, doc, sandbox) : null;
    if (slip) c.add("warning", "import-outside-root", `${q("@" + ref.path, 200)} climbs out of the project, but ${q(slip, 200)} is at the top of it. There is one ../ too many`, ref.line);
    else if (f.state === "outside") c.add("info", "import-outside-root", `${q("@" + ref.path, 200)} is outside this folder, so it wasn't checked. Gemini CLI loads it only when it's in the same Git repository`, ref.line);
    // With no Git repository in sight this is often an unpacked copy, where the import is fine at home.
    else if (!(edge.none && f.rel !== undefined)) c.add("warning", "import-outside-root", `${q("@" + ref.path, 200)} is not loaded: Gemini CLI takes imports only from the Git repository this file is in${edge.none ? ", or from its own folder when there is none" : edge.dir ? ` (${dp(edge.dir)})` : ""}, and that file is outside it ${LIVE}`, ref.line);
  }
  await chains(doc, tops, imports, edge, sandbox, c);
}

/** What lint.ts leaves alone too: an alias, a placeholder, a possessive. */
const notAPath = (ref: ImportRef, doc: Doc): boolean => (TS_ALIAS.test(ref.path) && /[A-Za-z]{2}/.test(doc.lines.line(ref.line - 1).replace(/@\/[\w/-]*/g, ""))) || /[<>{}]/.test(ref.path) || /['’]s$/.test(ref.path);

const extra = (raw: string, want: string): string => `Gemini CLI reads the path as ${q(raw, 200)}, with the ${q(raw.slice(want.length), 20)} on the end, and no file has that name. Put a space before the ${q(raw.slice(want.length), 20)} or drop it`;

async function missing(ref: ImportRef, doc: Doc, dir: string, sandbox: Sandbox, c: Findings): Promise<void> {
  const base = path.join(doc.file.root.real, dir);
  let sure = importIsSurelyFile(ref);
  // An npm import path (@scope/name/sub), when there's no folder named like the scope.
  if (sure && NPM_SUBPATH.test(ref.path) && (await sandbox.probe(ref.path.slice(0, ref.path.indexOf("/")), base)).state === "missing") sure = false;
  if (!sure && HEADING.test(doc.lines.line(ref.line - 1))) return;
  if (sure && (await optionalImport(ref.path, base, sandbox))) return c.add("info", "broken-import", optionalMessage(`@${ref.path}`), ref.line);
  const then = sure ? ". Fix the path or remove the line" : ref.looksLikePath ? ". If this is an npm package name, not a file, wrap it in backticks" : ". If this is not a file, wrap it in backticks";
  c.add(sure ? "warning" : "info", "broken-import", `${q("@" + ref.path, 200)} is read as an import but the file does not exist${then}`, ref.line);
}

/**
 * Imports of files that exist, written in a way Gemini CLI doesn't read. `written` is what a person would call an
 * import: an @path outside code, comments and quotes. Returns where the ones it reported are.
 */
async function notRead(doc: Doc, dir: string, refs: readonly GeminiRef[], written: readonly ImportRef[], imports: GeminiImports, edge: Edge, c: Findings): Promise<Set<number>> {
  const read = new Map(refs.map((r) => [r.at, r]));
  const out = new Set<number>();
  // Past the scanner's limit nothing is known.
  const last = refs.length ? refs[refs.length - 1]!.at : Infinity;
  for (const im of written) {
    const got = read.get(im.at);
    if (got?.raw === im.path || got?.path === im.path || (refs.length >= 2000 && im.at > last) || notAPath(im, doc)) continue;
    if (im.path.startsWith("~")) {
      out.add(im.at);
      c.add("warning", "import-outside-root", `${q("@" + im.path, 200)} is not loaded: Gemini CLI doesn't read ~ in an import, and takes imports only from the Git repository this file is in ${LIVE}`, im.line);
      continue;
    }
    const there = await imports.find({ ...im, raw: im.path }, dir, edge);
    if (there.state !== "file") continue;
    // It loads after all: a file really is called that.
    if (got && (await imports.find(got, dir, edge)).state === "file") continue;
    out.add(im.at);
    const first = im.path[0]!;
    const why = got
      ? im.path.includes(" ")
        ? `Gemini CLI ends a path at the first space, with a backslash before it or not ${LIVE}. Rename the file or its folder, without the space`
        : extra(got.raw, im.path)
      : im.afterParen
        ? `Gemini CLI only reads an @import that starts a line or follows a space, and this one comes right after "(" ${LIVE}. Take it out of the parentheses or put a space on both sides`
        : im.at === 1 && doc.text.charCodeAt(0) === 0xfeff
          ? `the file starts with a byte order mark, and Gemini CLI only reads an @import that starts a line or follows a space ${LIVE}. Save the file without the mark or put an empty line first`
          : !/[./A-Za-z]/.test(first)
            ? `for Gemini CLI the path has to start with a letter, a dot or a slash ${LIVE}. Write ${q(`@./${im.path}`, 200)}`
            : `Gemini CLI takes everything between two backticks for code, over any number of lines, and this import is between two of them ${LIVE}. Close or remove the stray backtick above it`;
    c.add("warning", "broken-import", `${q("@" + im.raw, 200)} is not loaded: ${why}`, im.line);
  }
  return out;
}

/** Problems inside imported files, reported on the import in this file that starts the chain. */
async function chains(doc: Doc, tops: ReadonlyArray<{ ref: GeminiRef; rel: string; real: string }>, imports: GeminiImports, edge: Edge, sandbox: Sandbox, c: Findings): Promise<void> {
  const seen = new Set<string>([doc.file.rel]);
  const loaded = new Set<string>();
  const deep: Array<{ real: string; line: number; message: string }> = [];
  let opened = 0;
  const visit = async (rel: string, real: string, chain: string[], line: number): Promise<void> => {
    if (seen.has(rel)) return;
    seen.add(rel);
    loaded.add(real);
    const shown = sandbox.display(real).replace(/\\/g, "/");
    const refused = policyRefusal(shown);
    if (refused) {
      if (!IMPORTED_TEXT.test(shown)) return;
      const why = refused.includes("is not a markdown file") ? "it only reads markdown" : "it never reads .env files, git internals, dependencies or settings";
      c.add("warning", "unlinted-steering-target", `${q(chain.join(" -> "), 300)} loads a file AsItIs does not read (${why}), so it was not checked for hidden instructions or invisible characters. Review it by hand, or make it a .md file`, line);
      return;
    }
    if (++opened > MAX_CHAIN_FILES) return;
    let child: Doc;
    try {
      const f = await sandbox.open(real);
      child = analyse(f, sandbox.displayFile(f));
    } catch {
      return; // unreadable, refused or not text: not followed
    }
    // Checked on its own, so a broken import is reported once.
    if (IMPORT_KINDS.includes(child.kind.kind)) return;
    for (const ref of geminiImports(child)) {
      if (!importIsSurelyFile(ref) || !IMPORTED_TEXT.test(ref.path) || IMPORT_PLACEHOLDER.test(ref.path)) continue;
      const f = await imports.find(ref, dirOf(rel), edge);
      const label = q([...chain, `@${ref.path}`].join(" -> "), 300);
      const where = `${child.path} line ${ref.line}`;
      if (f.state === "file") {
        if (chain.length >= VENDOR.geminiImportMaxDepth) deep.push({ real: f.real!, line, message: `${label}: the last file is ${chain.length + 1} hops from this one and Gemini CLI follows imports only ${VENDOR.geminiImportMaxDepth} hops deep, so it is not loaded. Import it from a file closer to this one` });
        else await visit(f.rel!, f.real!, [...chain, `@${ref.path}`], line);
        continue;
      }
      if (f.state !== "missing" || ref.where) continue;
      if (ref.raw !== ref.path && (await imports.find({ ...ref, raw: ref.path }, dirOf(rel), edge)).state === "file") c.add("warning", "broken-import", `${label}: the import at ${where} is not loaded: ${extra(ref.raw, ref.path)}`, line);
      else if (await optionalImport(ref.path, path.join(doc.file.root.real, dirOf(rel)), sandbox)) c.add("info", "broken-import", `${label}: ${optionalMessage("the last file")}`, line);
      else c.add("warning", "broken-import", `${label}: the last file does not exist (imported at ${where}), so that part of the instructions never loads. Fix the path there or remove the import`, line);
    }
  };
  for (const t of tops) await visit(t.rel, t.real, [`@${t.ref.path}`], t.ref.line);
  // A file cut off on one path may still load through another, shorter one.
  for (const d of deep) if (!loaded.has(d.real)) c.add("warning", "broken-import", d.message, d.line);
}
