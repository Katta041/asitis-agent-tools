// The @imports Copilot CLI reads in an instruction file.
//
// Tested against Copilot CLI 1.0.129 (headless, macOS, 2 January 2027), 114 spellings, two runs each:
// - an @ counts anywhere except right after a letter, a digit or one of . _ + - (so not in me@host.md);
// - the path runs to the next white space or one of " ' ` < >, and then loses a run of ) ] } . , : ; ! ? and
//   slashes from its end. Anything else stays part of the name: @b.md* and @b.md#top find no file;
// - nothing is read inside a fenced block (``` or ~~~, closed or not) or a code span. HTML comments, HTML
//   blocks, frontmatter and lines indented like code are read like any other text;
// - a bare word (@notes) and a folder load nothing; @docs/n, with a slash and no extension, loads.
// Linear: one pass over each line.

import { CAPS } from "./limits.js";
import type { Doc } from "./doc.js";
import type { ImportRef } from "./scan.js";

const BEFORE = /[A-Za-z0-9._+-]/;
const STOP = /[\s"'`<>]/;
const TAIL = ")]}.,:;!?/";

/** Marks the characters of a line that sit inside a code span: a run of backticks up to the next run of the same length. */
function codeSpans(line: string): Uint8Array | null {
  if (!line.includes("`")) return null;
  const runs: Array<[number, number]> = [];
  for (let i = 0; i < line.length; ) {
    if (line.charCodeAt(i) !== 96) { i++; continue; }
    let j = i;
    while (j < line.length && line.charCodeAt(j) === 96) j++;
    runs.push([i, j - i]);
    i = j;
  }
  const mask = new Uint8Array(line.length);
  // The next run of each length, found from the right, so matching a run to its closer is one lookup.
  const next = new Int32Array(runs.length).fill(-1);
  const last = new Map<number, number>();
  for (let k = runs.length - 1; k >= 0; k--) {
    next[k] = last.get(runs[k]![1]) ?? -1;
    last.set(runs[k]![1], k);
  }
  for (let k = 0; k < runs.length; ) {
    const close = next[k]!;
    if (close < 0) { k++; continue; }
    mask.fill(1, runs[k]![0], runs[close]![0] + runs[close]![1]);
    k = close + 1;
  }
  return mask;
}

export function copilotImports(doc: Pick<Doc, "lines" | "fence">): ImportRef[] {
  const out: ImportRef[] = [];
  const { lines, fence } = doc;
  for (let li = 0; li < lines.count && out.length < CAPS.maxLinkChecks; li++) {
    if (fence[li]) continue;
    const line = lines.line(li);
    if (!line.includes("@")) continue;
    const code = codeSpans(line);
    // The next stop character and where the trimmed path ends are kept between @s, so a line of "@@@@" or of
    // "@)))))" is still read once.
    let stopAt = -1;
    let trimmedFor = -1;
    let trimmed = -1;
    for (let at = line.indexOf("@"); at >= 0 && out.length < CAPS.maxLinkChecks; at = line.indexOf("@", at + 1)) {
      if (code?.[at] || (at > 0 && BEFORE.test(line[at - 1]!))) continue;
      if (stopAt < at + 1) {
        stopAt = at + 1;
        while (stopAt < line.length && !STOP.test(line[stopAt]!)) stopAt++;
      }
      let end = Math.min(stopAt, at + 1 + CAPS.maxTargetChars);
      if (end === trimmedFor) end = Math.max(trimmed, at + 1);
      else {
        trimmedFor = end;
        while (end > at + 1 && TAIL.includes(line[end - 1]!)) end--;
        trimmed = end;
      }
      const path = line.slice(at + 1, end);
      if (!path || path.startsWith("@")) continue;
      out.push({ line: li + 1, raw: path, path, looksLikePath: path.includes("/") || /\.[A-Za-z0-9]{1,10}$/.test(path), at: lines.start(li) + at, afterParen: false });
    }
  }
  return out;
}
