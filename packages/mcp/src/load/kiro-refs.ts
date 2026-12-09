// Kiro file references in steering files: #[[file:path]], #[[file:path:12]], #[[file:path:12-28]]
// and #[[folder:path]] (Kiro steering docs, "File references", read 2 December 2026).

import type { Doc } from "../doc.js";
import { codeSpans } from "../refs.js";
import { patternList } from "./glob.js";

/** Takes the braces off a group with no comma in it: "{app/**}" is "app/**". */
function unwrapBraces(p: string): string {
  for (let round = 0; round < 8; round++) {
    let depth = 0;
    let start = -1;
    let comma = false;
    let next: string | null = null;
    for (let i = 0; i < p.length; i++) {
      const c = p[i]!;
      if (c === "\\") { i++; continue; }
      if (c === "{") { if (depth === 0) { start = i; comma = false; } depth++; }
      else if (c === "," && depth === 1) comma = true;
      else if (c === "}" && depth > 0 && --depth === 0 && !comma) { next = p.slice(0, start) + p.slice(start + 1, i) + p.slice(i + 1); break; }
    }
    if (next === null) return p;
    p = next;
  }
  return p;
}

/**
 * fileMatchPattern as a list of globs. A whole pattern wrapped in braces, as in
 * "{src/app/*.{ts,tsx}}", is common in real steering files and is a group of one in VS Code
 * style globs, so the outer braces come off before matching.
 */
export function kiroPatterns(v: unknown): string[] {
  return patternList(v).map(unwrapBraces);
}

export interface KiroRef {
  kind: "file" | "folder";
  /** The path as written, without a line or line range. */
  path: string;
  /** The whole reference as written, for messages. */
  raw: string;
  /** 1-based line. */
  line: number;
}

/** References read per file. A file with more is still linted; the rest are not checked. */
const MAX_REFS = 200;
/** Longest reference considered, in characters. */
const MAX_REF_CHARS = 600;

/**
 * The folder Kiro opens as the workspace for a steering file, root-relative ("" for the root), or
 * null when the path is not under .kiro/steering/.
 */
export function kiroWorkspace(rel: string): string | null {
  if (rel.startsWith(".kiro/steering/")) return "";
  const at = rel.lastIndexOf("/.kiro/steering/");
  return at < 0 ? null : rel.slice(0, at);
}

/**
 * References outside frontmatter, fenced code and inline code. Placeholders (<name>, {name}, *),
 * absolute paths and ~ paths are left out: they are examples or point at one person's machine.
 */
export function kiroFileRefs(doc: Doc): KiroRef[] {
  const out: KiroRef[] = [];
  if (!doc.text.includes("#[[")) return out;
  const first = doc.frontmatter.present ? doc.frontmatter.endLine + 1 : 0;
  let tried = 0;
  for (let i = first; i < doc.lines.count && tried < MAX_REFS; i++) {
    if (doc.fence[i]) continue;
    const line = doc.lines.line(i);
    let at = line.indexOf("#[[");
    if (at < 0) continue;
    const spans = codeSpans(line);
    for (; at >= 0 && tried < MAX_REFS; at = line.indexOf("#[[", at + 3)) {
      tried++;
      const rest = line.slice(at + 3, at + 3 + MAX_REF_CHARS);
      const kind = rest.startsWith("file:") ? "file" : rest.startsWith("folder:") ? "folder" : null;
      const end = rest.indexOf("]]");
      if (!kind || end < 0) continue;
      if (spans.some(([s, e]) => at >= s && at < e)) continue;
      let p = rest.slice(kind.length + 1, end).trim();
      if (kind === "file") p = p.replace(/:\d{1,9}(?:-\d{1,9})?$/, "");
      p = p.replace(/\\/g, "/");
      if (!p || /[<>{}*$|"]/.test(p) || p.startsWith("~") || p.startsWith("/") || /^[A-Za-z]:\//.test(p)) continue;
      out.push({ kind, path: p, raw: `#[[${rest.slice(0, end)}]]`, line: i + 1 });
    }
  }
  return out;
}
