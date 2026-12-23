// How much of MEMORY.md Claude Code loads. The docs say "the first 200 lines or 25KB, whichever comes
// first". I measured it on 2.1.357 (and 2.1.328, same results) on 23 December 2026 by recording the
// request Claude Code sends, with ASCII, 2-byte, 3-byte and emoji files:
// - Frontmatter, block-level HTML comments (not ones indented into a list item) and blank space at both
//   ends are removed first and don't count.
// - 25KB is 25,000 UTF-16 code units (JavaScript's string length), not bytes and not code points. A
//   70 KB Chinese file of 24,150 units loads whole. The CR of a CRLF counts.
// - It takes the first 200 lines, then cuts those at the last line that ends within 25,000 units. The
//   newline after that line is not counted. Only a first line over 25,000 units is cut partway.

import type { Doc } from "./doc.js";
import { VENDOR } from "./limits.js";
import { blockCommentSpans } from "./load/files.js";

export interface MemoryIndexLoad {
  /** The text that loads. */
  text: string;
  /** Lines and UTF-16 code units that count toward the limits, before any cut. */
  lines: number;
  chars: number;
  /** Which limit cut the file, or null when all of it loads. */
  cutBy: "lines" | "chars" | null;
  /** Whole lines that load. 0 when the first line alone is over the limit. */
  keptLines: number;
  /** 1-based line in the file of the nth (1-based) counted line. */
  sourceLine: (n: number) => number;
}

/** Offset of the nth "\n" (1-based) in s, or -1. */
function nthBreak(s: string, n: number): number {
  let at = -1;
  for (let i = 0; i < n; i++) {
    at = s.indexOf("\n", at + 1);
    if (at < 0) return -1;
  }
  return at;
}

function countBreaks(s: string): number {
  let n = 0;
  for (let at = s.indexOf("\n"); at >= 0; at = s.indexOf("\n", at + 1)) n++;
  return n;
}

/**
 * Tells whether an indented comment is part of the list item above it ("- entry", then "  <!-- x -->"):
 * Claude Code leaves those in, so they load and count. Asked in file order, so it reads each line once.
 */
class ListItems {
  private next = 0;
  /** Smallest indent that is still inside a list item here; Infinity outside a list. */
  private width = Infinity;
  constructor(private readonly doc: Doc) {}

  contains(at: number): boolean {
    const { lines } = this.doc;
    const li = lines.lineOf(at);
    for (; this.next < li; this.next++) {
      const l = lines.line(this.next);
      if (!l.trim()) continue;
      if (/^\S/.test(l)) this.width = Infinity;
      const item = /^ *(?:[-*+]|\d{1,9}[.)]) {1,4}(?=\S)/.exec(l);
      if (item) this.width = Math.min(this.width, item[0].length);
    }
    return at - lines.start(li) >= this.width;
  }
}

export function memoryIndexLoad(doc: Doc): MemoryIndexLoad {
  const s = doc.text;
  const fm = doc.frontmatter;
  const start = !fm.present ? 0 : fm.endLine + 1 < doc.lines.count ? doc.lines.start(fm.endLine + 1) : s.length;

  // The parts of the file that count, as offsets into it. A removed comment takes the line breaks after it.
  const parts: Array<{ from: number; to: number }> = [];
  const items = new ListItems(doc);
  let from = start;
  for (const c of blockCommentSpans(doc)) {
    if (c.from < from || items.contains(c.from)) continue;
    parts.push({ from, to: c.from });
    from = c.to;
    while (s[from] === "\n" || s[from] === "\r") from++;
  }
  parts.push({ from, to: s.length });

  const joined = parts.map((p) => s.slice(p.from, p.to)).join("");
  const lead = joined.length - joined.trimStart().length;
  const raw = joined.trim();
  // Removing a comment also turns CRLF into LF; without one the CR is there and counts.
  const body = parts.length > 1 ? raw.replace(/\r\n/g, "\n") : raw;

  const sourceLine = (n: number): number => {
    let at = lead + (n > 1 ? nthBreak(raw, n - 1) + 1 : 0);
    for (const p of parts) {
      if (at < p.to - p.from) return doc.lines.lineOf(p.from + at) + 1;
      at -= p.to - p.from;
    }
    return Math.max(1, doc.lines.count);
  };

  const lines = body ? countBreaks(body) + 1 : 0;
  const overLines = lines > VENDOR.memoryIndexLines;
  let text = overLines ? body.slice(0, nthBreak(body, VENDOR.memoryIndexLines)) : body;
  let keptLines = Math.min(lines, VENDOR.memoryIndexLines);
  let cutBy: MemoryIndexLoad["cutBy"] = overLines ? "lines" : null;
  if (text.length > VENDOR.memoryIndexChars) {
    const at = text.lastIndexOf("\n", VENDOR.memoryIndexChars);
    text = text.slice(0, at > 0 ? at : VENDOR.memoryIndexChars);
    keptLines = at > 0 ? countBreaks(text) + 1 : 0;
    cutBy = "chars";
  }
  return { text, lines, chars: body.length, cutBy, keptLines, sourceLine };
}
