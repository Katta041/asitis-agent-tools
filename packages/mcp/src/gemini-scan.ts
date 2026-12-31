// The @imports Gemini CLI finds in a file, by its own rules, which aren't Claude Code's.
//
// memoryImportProcessor.ts at v0.74.1 (findImports, findCodeRegions), checked in runs of Gemini CLI 0.74.1
// (gemini -p, macOS, 31 December 2026):
// - an @ counts at the start of the file or after a space, tab or line end. The word runs to the next of those,
//   and has to start with a letter, a dot or a slash, so @01-a.md, @_a.md and @~/a.md are text. Punctuation, #,
//   backticks and a backslash are part of the path;
// - only text between backticks is code: /(`+)([\s\S]*?)\1/ over the whole file, so two stray backticks far apart
//   switch off every import between them. HTML comments, frontmatter, ~~~ fences, quotes, an unclosed ``` fence
//   and indented lines are not code, and an import in one of them loads;
// - http://, https:// and file:// are refused.

import { CAPS } from "./limits.js";
import type { LineIndex } from "./text.js";
import type { ImportRef } from "./scan.js";

export interface GeminiRef extends ImportRef {
  /** It sits where a reader takes it for text, and Gemini CLI doesn't. */
  where?: "an HTML comment" | "frontmatter" | "a code block" | "quotes";
}

interface Parsed {
  text: string;
  lines: LineIndex;
  fence: Uint8Array;
  frontmatter: { present: boolean; endLine: number };
}

const blank = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13;

/**
 * Gemini CLI's code regions, in order: next(at) says whether at is inside one. The same answers as its regex, in
 * linear time. For a run of n backticks the regex takes the longest opening that is closed later: n if some
 * later run is as long, else the longest later run, or half of this one, whichever is more.
 */
export class GeminiCode {
  private readonly starts: Int32Array;
  private readonly sizes: Int32Array;
  /** The longest run after this one. */
  private readonly later: Int32Array;
  private run = 0;
  /** Backticks of the current run already used. */
  private used = 0;
  from = -1;
  to = -1;

  constructor(text: string) {
    let count = 0;
    const each = (f: (at: number, size: number) => void): void => {
      for (let i = text.indexOf("`"); i >= 0; ) {
        let j = i + 1;
        while (text.charCodeAt(j) === 96) j++;
        f(i, j - i);
        i = text.indexOf("`", j);
      }
    };
    each(() => void count++);
    this.starts = new Int32Array(count);
    this.sizes = new Int32Array(count);
    this.later = new Int32Array(count);
    let k = 0;
    each((at, size) => {
      this.starts[k] = at;
      this.sizes[k++] = size;
    });
    for (let i = count - 2; i >= 0; i--) this.later[i] = Math.max(this.later[i + 1]!, this.sizes[i + 1]!);
  }

  /** Whether the character at `at` is in code. Ask in rising order. */
  has(at: number): boolean {
    while (this.to <= at && this.run < this.starts.length) {
      const n = this.sizes[this.run]! - this.used;
      const start = this.starts[this.run]! + this.used;
      if (n === 0 || start > at) {
        if (n > 0) break;
        this.run++;
        this.used = 0;
        continue;
      }
      const half = n >> 1;
      const far = Math.min(n, this.later[this.run]!);
      if (half >= far) {
        // One backtick with none after it opens nothing.
        if (half) [this.from, this.to] = [start, start + 2 * half];
        this.used += Math.max(1, 2 * half);
        continue;
      }
      let r = this.run + 1;
      while (this.sizes[r]! < far) r++;
      [this.from, this.to] = [start, this.starts[r]! + far];
      this.run = r;
      this.used = far;
    }
    return at >= this.from && at < this.to;
  }
}

const found = new WeakMap<LineIndex, GeminiRef[]>();

/** The imports Gemini CLI reads in a file, at most CAPS.maxLinkChecks. Kept per parsed text. */
export function geminiImports(doc: Parsed): GeminiRef[] {
  let out = found.get(doc.lines);
  if (!out) found.set(doc.lines, (out = scan(doc)));
  return out;
}

function scan({ text: s, lines, fence, frontmatter }: Parsed): GeminiRef[] {
  const out: GeminiRef[] = [];
  let code: GeminiCode | null = null;
  const front = frontmatter.present ? frontmatter.endLine : -1;
  let open = -1;
  let close = 0; // the last HTML comment looked at is [open, close)
  let quoteLine = -1;
  let quoteAt = 0;
  let quotes = 0;
  for (let i = 0; out.length < CAPS.maxLinkChecks; ) {
    const at = s.indexOf("@", i);
    if (at < 0) break;
    if (at > 0 && !blank(s.charCodeAt(at - 1))) { i = at + 1; continue; }
    let j = at + 1;
    while (j < s.length && !blank(s.charCodeAt(j))) j++;
    i = j + 1;
    if (!/[./A-Za-z]/.test(s.charAt(at + 1)) || j - at > CAPS.maxTargetChars) continue;
    code ??= new GeminiCode(s);
    if (code.has(at)) continue;
    const raw = s.slice(at + 1, j);
    if (/^(?:https?|file):\/\//.test(raw)) continue;
    let cut = raw.length;
    while (cut > 0 && ".,;:!?)]*\"'“”‘’".includes(raw[cut - 1]!)) cut--;
    const path = raw.slice(0, cut);
    if (!path) continue;
    const li = lines.lineOf(at);
    while (open < s.length && close <= at) {
      const next = s.indexOf("<!--", close);
      open = next < 0 ? s.length : next;
      const end = next < 0 ? -1 : s.indexOf("-->", next + 4);
      close = end < 0 ? s.length : end + 3;
    }
    if (li !== quoteLine) [quoteLine, quoteAt, quotes] = [li, lines.start(li), 0];
    for (; quoteAt < at; quoteAt++) {
      const c = s.charCodeAt(quoteAt);
      if (c === 34 || c === 0x201c || c === 0x201d) quotes++;
    }
    const where = li <= front ? "frontmatter" : fence[li] ? "a code block" : at >= open && at < close ? "an HTML comment" : quotes % 2 ? "quotes" : undefined;
    out.push({ line: li + 1, raw, path, looksLikePath: path.includes("/") || /\.[A-Za-z0-9]{1,10}$/.test(path), afterParen: false, at, ...(where ? { where } : {}) });
  }
  return out;
}
