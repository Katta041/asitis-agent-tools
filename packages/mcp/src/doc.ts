// A parsed view of one opened file, shared by every tool.

import { classify, inMemoryFolder, refineLoad, type Classified } from "./kinds.js";
import { readFrontmatter, type Frontmatter } from "./frontmatter.js";
import type { OpenedFile } from "./paths.js";
import { fenceMask } from "./scan.js";
import { decode, LineIndex, profile, type Profile } from "./text.js";

export interface Doc {
  file: OpenedFile;
  /** Display path (root-relative). */
  path: string;
  text: string;
  lines: LineIndex;
  profile: Profile;
  frontmatter: Frontmatter;
  fence: Uint8Array;
  kind: Classified;
}

export function analyse(file: OpenedFile, displayPath: string): Doc {
  const { text } = decode(file.buf);
  const lines = new LineIndex(text);
  const prof = profile(file.buf, text, lines);
  const classified = classify(file.rel, inMemoryFolder(file.rel, !!file.root.extra));
  const frontmatter = readFrontmatter(lines, classified.kind);
  const fence = fenceMask(lines, frontmatter.present ? frontmatter.endLine : -1);
  const kind = refineLoad(classified, frontmatter.present ? frontmatter.data : null, file.rel);
  return { file, path: displayPath, text, lines, profile: prof, frontmatter, fence, kind };
}

/** The parts of a parsed file that depend on its kind, per file and kind. */
const byKind = new WeakMap<LineIndex, Map<string, Pick<Doc, "frontmatter" | "fence">>>();

/**
 * The same file under another path, sharing the buffer, the text and the parse: only the path and what
 * follows from it (kind, when it loads) are new. A repo can link one big file from thousands of places.
 */
export function docAt(doc: Doc, rel: string, abs: string, display: (f: OpenedFile) => string): Doc {
  const { linkTarget, lexical: _, ...rest } = doc.file;
  const realRel = linkTarget ?? doc.file.rel;
  const file: OpenedFile = { ...rest, rel, ...(rel.toLowerCase() === realRel.toLowerCase() ? { rel: realRel } : { linkTarget: realRel, lexical: abs }) };
  const classified = classify(rel, inMemoryFolder(rel, !!file.root.extra));
  let kinds = byKind.get(doc.lines);
  if (!kinds) byKind.set(doc.lines, (kinds = new Map([[doc.kind.kind, { frontmatter: doc.frontmatter, fence: doc.fence }]])));
  let part = kinds.get(classified.kind);
  if (!part) {
    const frontmatter = readFrontmatter(doc.lines, classified.kind);
    const end = (f: Frontmatter): number => (f.present ? f.endLine : -1);
    part = { frontmatter, fence: end(frontmatter) === end(doc.frontmatter) ? doc.fence : fenceMask(doc.lines, end(frontmatter)) };
    kinds.set(classified.kind, part);
  }
  const kind = refineLoad(classified, part.frontmatter.present ? part.frontmatter.data : null, rel);
  return { ...doc, ...part, file, path: display(file), kind };
}
