// The @imports Claude Code finds in a file. It parses the markdown first, so what stands around an @ decides.
//
// From 178 short files run with 2.1.357 (macOS, claude -p, 31 December 2026), kept in
// test/data/claude-imports-2.1.357.json, and 6,000 made-up repositories:
// - an @ counts at the start of a piece of text or after white space. A piece starts after anything markdown takes
//   out: **@x.md**, [@x.md](y), x<br>@x.md, `code`@x.md. So "(@x.md)" and "~~@x.md~~" are not imports;
// - the path runs to white space, or to the end of that piece. "\ " is a space in it, and it's cut at #;
// - a path that ends in .md loses a run of .,;:!?)]} after it. @data.json: and @NOTES. keep theirs, and load
//   nothing. (2.1.334 didn't do this for .md either, 2.1.341 does; the changelog has it under 2.1.339);
// - nothing in a code span, a code block, an indented block or an HTML block counts. A backtick that never closes
//   is only a backtick. In a comment block, what follows the --> counts, as plain text;
// - quotes mean nothing to it: say "see @x.md now" is an import.
// Other tools read an @ their own way: extractImports in scan.ts.

import { CAPS } from "./limits.js";
import { HTML_BLOCK_TAG, HTML_LONE_TAG, HTML_RAW_START, RAW_TAG, type BlockEnd, type ImportRef } from "./scan.js";
import type { LineIndex } from "./text.js";

/** What ends a sentence around a path: what the author can't have meant as part of it. */
const NOT_MEANT = ".,;:!?)]}*\"'“”‘’";

/** A stretch of one paragraph on one line. */
interface Piece { line: number; from: number; to: number }

const isSpace = (c: number): boolean => c === 32 || (c >= 9 && c <= 13) || c === 0xfeff || (c > 127 && /\s/.test(String.fromCharCode(c)));
const isBlank = (c: number): boolean => c === 32 || (c >= 9 && c <= 13);
const isPunct = (c: number): boolean => (c > 32 && c < 48) || (c > 57 && c < 65) || (c > 90 && c < 97) || (c > 122 && c < 127) || (c > 127 && /[\p{P}\p{S}]/u.test(String.fromCharCode(c)));
/** Longest line start a pattern is tried on, so a pattern costs the same on any line. */
const HEAD = 2000;
/** Lists in lists that are followed. */
const DEEPEST = 200;
const LINK_DEF = /^\[((?:\\.|[^[\]\\]){1,999})\]:[ \t]*(?:<[^<>]*>|[^\s<]\S*)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;
const RULE_LINE = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const label = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The @imports Claude Code reads from `from` (an offset, past the frontmatter) on, in order. `fence`: lines in fenced
 * code. `html`, one entry per line, gets the 1-based line that started the HTML block a line is in, comments left out.
 */
export function claudeImports(lines: LineIndex, fence: Uint8Array, from = 0, html?: Uint32Array): ImportRef[] {
  const s = lines.text;
  if (s.indexOf("@", from) < 0) return [];
  const out: ImportRef[] = [];
  const first = lines.lineOf(from);
  const defs = new Set<string>();
  const paragraphs: Piece[][] = [];
  let paragraph: Piece[] | null = null;
  let hasAt = false;
  const flush = (): void => {
    if (paragraph && hasAt) paragraphs.push(paragraph);
    paragraph = null;
    hasAt = false;
  };
  /** Columns where the text of the open list items starts. */
  const items: number[] = [];
  /** For each of them, whether there's been a blank line in it. */
  const gaps: boolean[] = [];
  const item = (at: number): void => { items.push(at); gaps.push(false); };
  const cutItems = (n: number): void => { items.length = n; gaps.length = n; };
  let open: BlockEnd | "blank" | null = null;
  /** Items open when the HTML block started: a block ends with its item. */
  let openAt = 0;
  let openLine = 0;
  /** The first line of an open comment block, else -1. */
  let comment = -1;
  let commentFrom = 0;
  const closeComment = (to: number): void => {
    if (comment >= 0) paragraphs.push([{ line: -1 - comment, from: commentFrom, to }]);
    comment = -1;
  };

  for (let i = first; i < lines.count; i++) {
    const e = lines.end(i);
    let p = i === first ? from : lines.start(i);
    if (p === 0 && s.charCodeAt(0) === 0xfeff) p++;
    if (fence[i]) { flush(); open = null; closeComment(p); continue; }
    let col = 0;
    const skipBlank = (): number => {
      const at = col;
      while (p < e && isBlank(s.charCodeAt(p))) { col += s.charCodeAt(p) === 9 ? 4 - (col % 4) : 1; p++; }
      return col - at;
    };
    skipBlank();
    if (p >= e) {
      flush();
      gaps.fill(true);
      if (open === "blank") open = null;
      continue;
    }
    if (open) {
      const bullet = items.length && openAt && col < items[items.length - 1]! && marker(s, p, e) > 0;
      if (!bullet) {
        if (html && comment < 0) html[i] = openLine;
        if (open !== "blank" && open.test(s.slice(p, Math.min(e, p + HEAD)))) { open = null; closeComment(e); }
        continue;
      }
      open = null;
      closeComment(p);
    }
    // Containers: list items and quotes, several on a line if need be.
    // Unindented text goes on with the paragraph of an item, unless there's a blank line in the item somewhere.
    const ended = paragraph ? items.findIndex((at, k) => col < at && gaps[k]) : -1;
    if (ended >= 0) { flush(); cutItems(ended); }
    let lazy = paragraph !== null;
    let code = false;
    let before = col; // blanks before this point, from the container's column
    if (!lazy) while (items.length && col < items[items.length - 1]!) cutItems(items.length - 1);
    let base = items.length && col >= items[items.length - 1]! ? items[items.length - 1]! : 0;
    for (;;) {
      before = col - base;
      if (before >= 4 && !lazy) { code = true; break; }
      if (before >= 4) break;
      const c = s.charCodeAt(p);
      if (c === 62) {
        if (!lazy) flush();
        p++;
        col++;
        base = col;
        if (s.charCodeAt(p) === 32) { p++; col++; base++; }
        else if (s.charCodeAt(p) === 9) base = col + 1;
        skipBlank();
        if (p >= e) { flush(); break; }
        continue;
      }
      const m = marker(s, p, e);
      if (!m || items.length >= DEEPEST || RULE_LINE.test(s.slice(p, Math.min(e, p + HEAD)).trimEnd())) break;
      const empty = p + m >= e;
      // Out of a list, a number other than 1 and an empty bullet don't end a paragraph.
      if (lazy && !items.length && (empty || (m > 1 && s.slice(p, p + m - 1) !== "1"))) break;
      flush();
      lazy = false;
      while (items.length && col < items[items.length - 1]!) cutItems(items.length - 1);
      p += m;
      col += m;
      const gap = skipBlank();
      base = gap > 4 ? col - gap + 1 : col;
      if (p >= e) { base = col - gap + 1; item(base); break; }
      item(base);
    }
    if (p >= e) continue;
    if (code) { flush(); continue; }
    const c = s.charCodeAt(p);
    /** A heading, a rule or a tag further left than the item's text ends the item, where plain text would go on with it. */
    const leave = (): void => {
      flush();
      while (items.length && col < items[items.length - 1]!) cutItems(items.length - 1);
    };
    const head = s.slice(p, Math.min(e, p + HEAD));
    if (before < 4 && c === 60) {
      // A tag line ends the text of a list item it isn't part of.
      const inList = items.length > 0;
      let started = false;
      for (const [start, end] of HTML_RAW_START) {
        if (!start.test(head)) continue;
        started = true;
        leave();
        openLine = i + 1;
        if (head.startsWith("<!--")) { comment = i; commentFrom = p; }
        else if (html) html[i] = openLine;
        if (!end.test(head)) { open = end; openAt = items.length; }
        else closeComment(e);
        break;
      }
      if (!started && (HTML_BLOCK_TAG.test(head) || ((!paragraph || inList) && !RAW_TAG.test(head) && HTML_LONE_TAG.test(head)))) {
        started = true;
        leave();
        open = "blank";
        openAt = items.length;
        openLine = i + 1;
        if (html) html[i] = openLine;
      }
      if (started) continue;
    }
    if (before < 4 && !paragraph && c === 91 && e - p < HEAD) {
      const d = LINK_DEF.exec(head.trimEnd());
      if (d) { defs.add(label(d[1]!)); continue; }
    }
    const heading = before < 4 && c === 35 && /^#{1,6}(?:\s|$)/.test(head);
    if (heading) leave();
    else if (before < 4 && (c === 42 || c === 45 || c === 95) && RULE_LINE.test(head.trimEnd())) { leave(); continue; }
    else if (before < 4 && paragraph && (c === 61 || c === 45) && /^(?:=+|-+)\s*$/.test(head)) { flush(); continue; }
    if (!paragraph) paragraph = [];
    paragraph.push({ line: i, from: p, to: e });
    if (!hasAt) for (let q = p; q < e; q++) if (s.charCodeAt(q) === 64) { hasAt = true; break; }
    if (heading) flush();
  }
  flush();

  for (const pieces of paragraphs) {
    if (out.length >= CAPS.maxLinkChecks) break;
    if (pieces[0]!.line < 0) afterComments(lines, pieces[0]!, out);
    else inline(s, pieces, defs, out);
  }
  return out;
}

/** Length of a list marker at p with the blank after it left out, or 0. */
function marker(s: string, p: number, e: number): number {
  const c = s.charCodeAt(p);
  let n = 0;
  if (c === 42 || c === 43 || c === 45) n = 1;
  else {
    while (n < 9 && s.charCodeAt(p + n) >= 48 && s.charCodeAt(p + n) <= 57) n++;
    if (!n || (s.charCodeAt(p + n) !== 46 && s.charCodeAt(p + n) !== 41)) return 0;
    n++;
  }
  return p + n >= e || isBlank(s.charCodeAt(p + n)) ? n : 0;
}

/** A comment block: its comments go, and what's left is searched as plain text. */
function afterComments(lines: LineIndex, piece: Piece, out: ImportRef[]): void {
  const s = lines.text;
  const text = s.slice(piece.from, piece.to);
  if (!text.includes("@")) return;
  // Comments are blanked out in place, so that offsets stay right. One that closes counts as nothing at all.
  let left = "";
  const at: number[] = [];
  for (let p = 0; p < text.length; ) {
    const a = text.indexOf("<!--", p);
    const z = a < 0 ? -1 : text.indexOf("-->", a + 4);
    const stop = z < 0 ? text.length : a;
    if (stop > p) { at.push(left.length, piece.from + p); left += text.slice(p, stop); }
    p = z < 0 ? text.length : z + 3;
  }
  let seg = 0;
  scan(left, null, (i) => {
    while (seg + 2 < at.length && at[seg + 2]! <= i) seg += 2;
    return at[seg + 1]! + (i - at[seg]!);
  }, lines, out);
}

const TAG = /<(?:[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|\/[A-Za-z][A-Za-z0-9-]*\s*>|[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>|[\w.!#$%&'*+/=?^`{|}~-]{1,100}@[A-Za-z0-9.-]{1,200}>)/y;
/** Where a link's address and title end, from its opening bracket. */
// One owner for each run of spaces: with an address that may be empty, "](" and 2,000 spaces took about k*k steps.
const LINK_TAIL = /\(\s*(?:(?:<[^<>\n]*>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+)(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*)?\)/y;
const CUT = 1;
const OFF = 2;

interface Delim { at: number; n: number; c: number; opens: boolean; closes: boolean; whole: number }

function inline(s: string, pieces: Piece[], defs: ReadonlySet<string>, out: ImportRef[]): void {
  // The paragraph on its own, without what the lines start with.
  const starts: number[] = [];
  let t = "";
  for (const p of pieces) {
    starts.push(t.length);
    t += `${s.slice(p.from, p.to)}\n`;
  }
  /** CUT: a piece of text ends or starts here. OFF: not text at all. */
  const flag = new Uint8Array(t.length + 1);
  // Backtick runs, each with the next one of its length.
  const nextRun = new Map<number, number>();
  if (t.includes("`")) {
    const last = new Map<number, number>();
    for (let i = t.length - 1; i >= 0; i--) {
      if (t.charCodeAt(i) !== 96) continue;
      let a = i;
      while (a > 0 && t.charCodeAt(a - 1) === 96) a--;
      const len = i - a + 1;
      const to = last.get(len);
      if (to !== undefined) nextRun.set(a, to);
      last.set(len, a);
      i = a;
    }
  }
  const off = (a: number, z: number): void => { flag.fill(OFF, a, z); flag[a]! |= CUT; flag[z]! |= CUT; };
  const brackets: Array<{ at: number; image: boolean; delims: number }> = [];
  const delims: Delim[] = [];
  /** The next "-->", "?>" or ">" from i on, looked for once per stretch, so a file full of openers stays linear. */
  const next = new Map<string, number>();
  const closes = (what: string, i: number): number => {
    let at = next.get(what) ?? -2;
    if (at !== -1 && at < i) next.set(what, (at = t.indexOf(what, i)));
    return at < 0 ? -1 : at + what.length;
  };
  for (let i = 0; i < t.length; ) {
    const c = t.charCodeAt(i);
    if (c === 92) {
      const n = t.charCodeAt(i + 1);
      if (n < 128 && isPunct(n)) { off(i, i + 2); i += 2; } else i++;
    } else if (c === 96) {
      let n = 1;
      while (t.charCodeAt(i + n) === 96) n++;
      const to = nextRun.get(i);
      if (to === undefined) i += n;
      else { off(i, to + n); i = to + n; }
    } else if (c === 60) {
      let end = -1;
      if (t.startsWith("<!--", i)) end = closes("-->", i + 4);
      else if (t.charCodeAt(i + 1) === 63) end = closes("?>", i + 2);
      else if (/^<![A-Za-z]/.test(t.slice(i, i + 3))) end = closes(">", i + 3);
      else if (t.charCodeAt(i + 1) !== 32) {
        TAG.lastIndex = 0;
        if (TAG.test(t.slice(i, i + HEAD))) end = i + TAG.lastIndex;
      }
      if (end < 0) i++;
      else { off(i, end); i = end; }
    } else if (c === 91) {
      brackets.push({ at: i, image: t.charCodeAt(i - 1) === 33 && !(flag[i - 1]! & OFF), delims: delims.length });
      i++;
    } else if (c === 93 && brackets.length) {
      const b = brackets.pop()!;
      let end = -1;
      if (t.charCodeAt(i + 1) === 40) {
        LINK_TAIL.lastIndex = 0;
        const head = t.slice(i + 1, i + 1 + CAPS.maxTargetChars);
        if (LINK_TAIL.test(head)) end = i + 1 + LINK_TAIL.lastIndex;
      }
      if (end < 0 && defs.size) {
        const z = t.charCodeAt(i + 1) === 91 ? t.indexOf("]", i + 2) : -1;
        if (z > i + 2 && z - i < 1000 && defs.has(label(t.slice(i + 2, z)))) end = z + 1;
        else if (i - b.at < 1000 && defs.has(label(t.slice(b.at + 1, i)))) end = z === i + 2 ? z + 1 : i + 1;
      }
      if (end < 0) { i++; continue; }
      if (b.image) { off(b.at - 1, end); delims.length = b.delims; }
      else {
        flag[b.at]! |= CUT;
        flag[b.at + 1]! |= CUT;
        emphasis(delims.splice(b.delims), flag);
        off(i, end);
        // No link in a link.
        for (let k = brackets.length - 1; k >= 0 && !brackets[k]!.image; k--) brackets.length = k;
      }
      i = end;
    } else if (c === 42 || c === 95) {
      let n = 1;
      while (t.charCodeAt(i + n) === c) n++;
      const l = i ? t.charCodeAt(i - 1) : 32;
      const r = i + n < t.length ? t.charCodeAt(i + n) : 32;
      const left = !isSpace(r) && (!isPunct(r) || isSpace(l) || isPunct(l));
      const right = !isSpace(l) && (!isPunct(l) || isSpace(r) || isPunct(r));
      const opens = c === 42 ? left : left && (!right || isPunct(l));
      const closes = c === 42 ? right : right && (!left || isPunct(r));
      if (opens || closes) delims.push({ at: i, n, c, opens, closes, whole: n });
      i += n;
    } else i++;
  }
  emphasis(delims, flag);

  let k = 0;
  scan(t, flag, (i) => {
    while (k + 1 < starts.length && starts[k + 1]! <= i) k++;
    return pieces[k]!.from + (i - starts[k]!);
  }, { lineAt: () => pieces[k]!.line }, out);
}

/** Marks where emphasis opens and closes, as CommonMark pairs * and _. Linear: a closer never looks below where one like it found nothing. */
function emphasis(delims: readonly Delim[], flag: Uint8Array): void {
  const stack: Delim[] = [];
  const bottom = new Map<number, number>();
  for (const d of delims) {
    while (d.closes && d.n > 0) {
      const key = d.c * 8 + (d.opens ? 4 : 0) + (d.whole % 3);
      const low = Math.min(bottom.get(key) ?? 0, stack.length);
      let j = stack.length - 1;
      for (; j >= low; j--) {
        const o = stack[j]!;
        if (o.c === d.c && !((o.closes || d.opens) && (o.whole + d.whole) % 3 === 0 && (o.whole % 3 || d.whole % 3))) break;
      }
      if (j < low) { bottom.set(key, stack.length); break; }
      const o = stack[j]!;
      const n = o.n > 1 && d.n > 1 ? 2 : 1;
      flag[o.at + o.n - n]! |= CUT;
      flag[o.at + o.n]! |= CUT;
      flag[d.at]! |= CUT;
      flag[d.at + n]! |= CUT;
      o.n -= n;
      d.n -= n;
      d.at += n;
      stack.length = o.n ? j + 1 : j;
    }
    if (d.opens && d.n > 0) stack.push(d);
  }
}

/** Finds the imports in a text. `flag` says where a piece starts and what isn't text; `offset` gives the place in the file. */
function scan(t: string, flag: Uint8Array | null, offset: (i: number) => number, lines: LineIndex | { lineAt: () => number }, out: ImportRef[]): void {
  // Double quotes so far on the line, to tell "Thanks @user" from an import that's meant.
  let quotes = 0;
  let q = 0;
  for (let at = t.indexOf("@"); at >= 0 && out.length < CAPS.maxLinkChecks; at = t.indexOf("@", at + 1)) {
    const place = offset(at);
    for (; q < at; q++) {
      const c = t.charCodeAt(q);
      if (c === 10) quotes = 0;
      else if (c === 34 || c === 0x201c || c === 0x201d) quotes++;
    }
    if (flag && flag[at]! & OFF) continue;
    const prev = at ? t.charCodeAt(at - 1) : 32;
    const cut = !!flag && (flag[at]! & CUT) !== 0;
    const afterParen = !cut && prev === 40;
    if (!cut && !afterParen && !isSpace(prev)) continue;
    let raw = "";
    let p = at + 1;
    let from = p;
    for (const stop = Math.min(t.length, at + 1 + CAPS.maxTargetChars); p < stop; p++) {
      if (flag && flag[p]) break;
      const c = t.charCodeAt(p);
      if (c === 92 && t.charCodeAt(p + 1) === 32) { raw += t.slice(from, p); from = ++p; continue; }
      if (c === 92 || isSpace(c)) break;
    }
    raw += t.slice(from, p);
    if (!raw || /^[@"']/.test(raw)) continue;
    let end = raw.length;
    while (end > 0 && NOT_MEANT.includes(raw[end - 1]!)) end--;
    const path = raw.slice(0, end);
    if (!path) continue;
    const line = ("lineAt" in lines ? lines.lineAt() : lines.lineOf(place)) + 1;
    const looksLikePath = path.includes("/") || /\.[A-Za-z0-9]{1,10}$/.test(path);
    // [@user](https://github.com/user) and "Thanks @user" are people. Said to be missing only when it's surely a file.
    const mention = quotes % 2 === 1 || ((cut || afterParen) && at > 0 && !isSpace(prev) && !/\.md(?:#|$)/i.test(path));
    out.push({ line, raw, path, looksLikePath, at: place, afterParen, ...(mention ? { mention: true as const } : {}) });
  }
}
