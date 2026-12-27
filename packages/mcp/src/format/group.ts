// Shorter listings for people. JSON, SARIF, GitHub annotations, the counts, the exit code, baselines
// and fingerprints never go through here: every finding stays its own finding there, so a repeat
// can't be hidden behind one that is suppressed or baselined.
//
// 26 December 2026: on two sets of 100 repos, duplicate-across-files and sec-skill-allowed-tools
// were right nearly every time, but a handful of repos printed hundreds of near-identical lines.

export interface Row {
  rule: string;
  severity: string;
  path: string;
  line: number;
  message: string;
}

/** Groups smaller than this are listed in full. */
export const GROUP_MIN = 4;

const DUP = "duplicate-across-files";
const GRANT = "sec-skill-allowed-tools";
/** The one part of a duplicate-across-files message that differs between lines shared with the same file. */
const OTHER_LINE = / line \d+; /;

/** What makes two findings the same thing said again, or null for a finding that is always listed. */
function keyOf(r: Row): string | null {
  // One file and one other file, so no file drops out of the listing.
  if (r.rule === DUP) return `${r.rule}\0${r.severity}\0${r.path}\0${r.message.replace(OTHER_LINE, "; ")}`;
  // The message names the grant, so only the very same grant is grouped.
  if (r.rule === GRANT) return `${r.rule}\0${r.severity}\0${r.message}`;
  return null;
}

export interface Grouped<T> {
  /** Findings to list in full, in the order given. */
  shown: T[];
  /** For a listed duplicate-across-files finding: the other lines of its file it stands for. */
  lines: Map<T, number[]>;
  /** Files with the same grant as a finding that is listed. */
  grants: Array<{ first: T; rest: T[] }>;
}

export function groupRepeats<T>(items: readonly T[], row: (t: T) => Row): Grouped<T> {
  const groups = new Map<string, T[]>();
  const keys = items.map((t) => {
    const k = keyOf(row(t));
    if (k !== null) {
      const g = groups.get(k);
      if (g) g.push(t);
      else groups.set(k, [t]);
    }
    return k;
  });
  const out: Grouped<T> = { shown: [], lines: new Map(), grants: [] };
  items.forEach((t, i) => {
    const g = keys[i] === null ? undefined : groups.get(keys[i]!);
    if (!g || g.length < GROUP_MIN) {
      out.shown.push(t);
      return;
    }
    if (g[0] !== t) return;
    out.shown.push(t);
    const rest = g.slice(1);
    if (row(t).rule === DUP) out.lines.set(t, rest.map((x) => row(x).line));
    else out.grants.push({ first: t, rest });
  });
  return out;
}

/** After a grouped finding that stands for other files (Finding.also): where the whole list is. */
export function alsoHint(also: readonly unknown[] | undefined): string {
  return also?.length ? ` (--format json lists ${also.length === 1 ? "the other file" : `all ${(also.length + 1).toLocaleString("en-US")} files`})` : "";
}

/** " (and 12 more lines: 14, 15, 18 ...)", all of them up to 60. */
export function moreLines(lines: readonly number[]): string {
  const cut = lines.length > 60 ? ` and ${lines.length - 60} others` : "";
  return ` (and ${lines.length} more lines of this file: ${lines.slice(0, 60).join(", ")}${cut})`;
}
