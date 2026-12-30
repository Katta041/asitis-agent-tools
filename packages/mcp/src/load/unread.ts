// Files Claude Code imports and asitis doesn't open: .rules, notes.txt, package.json.
//
// Claude Code follows the imports in such a file too, so whatever it names can load without asitis seeing
// why. asitis reads only markdown (paths.ts), so it names the file and says what it can't tell.
//
// Claude Code 2.1.357 (macOS, claude -p, project settings only, 24 sessions, 30 December 2026):
// - a .txt, .json, .yaml, .toml, .py, .ts, .sh, .csv, .lock, .html, .xml, .rst, .log or .env file loads, and so
//   does one with no extension (.rules, TEAM, Makefile). The imports in each of them are followed, in a comment
//   or a string as well, from the folder that file is really in;
// - .png, .mdx, .mdc, .markdown, .tpl, .env.local and x.rules don't load. The name in the import decides: s.md, a
//   link to x.mdc, does;
// - the four-hop limit counts these files like any other. A rule's imports work the same way.

import path from "node:path";
import { dp } from "../escape.js";
import { VENDOR } from "../limits.js";
import { IMPORTED_TEXT } from "../lint.js";
import { policyRefusal } from "../paths.js";
import { importTarget } from "../scan.js";
import { dirOf, importsOf, join, type FileIndex } from "./files.js";
import type { UnreadImport } from "./types.js";

/** Whether Claude Code loads an import written with this name, whatever the file is. */
export const loadsByImport = (name: string): boolean => path.posix.extname(name) === "" || IMPORTED_TEXT.test(name);

/** Imports looked at per file, as in expandImports. */
const MAX_PER_FILE = 200;
const known = new WeakMap<FileIndex, Map<string, Promise<UnreadImport[]>>>();

/** The unopened files these instruction files import, within the hops that leave their own imports one more. */
export async function unreadImports(files: FileIndex, starts: readonly string[]): Promise<UnreadImport[]> {
  let mine = known.get(files);
  if (!mine) known.set(files, (mine = new Map()));
  const out = new Map<string, UnreadImport>();
  for (const s of starts) {
    let p = mine.get(s);
    if (!p) mine.set(s, (p = search(files, s)));
    for (const u of await p) if (!out.has(u.rel)) out.set(u.rel, u);
  }
  return [...out.values()];
}

async function search(files: FileIndex, start: string): Promise<UnreadImport[]> {
  const out: UnreadImport[] = [];
  const seen = new Set<string | null>([null, await files.real(start)]);
  let frontier = [start];
  for (let hop = 1; hop < VENDOR.importMaxHops && frontier.length; hop++) {
    const next: string[] = [];
    for (const rel of frontier) {
      const d = await files.doc(rel);
      if (!d) continue;
      const dir = dirOf(d.file.linkTarget ?? d.file.rel);
      for (const im of importsOf(d).slice(0, MAX_PER_FILE)) {
        const t = importTarget(im, "claude");
        if (!t || /^(?:[~/]|[A-Za-z]:)/.test(t) || !loadsByImport(t)) continue;
        const to = path.posix.normalize(join(dir, t));
        if (to === ".." || to.startsWith("../")) continue;
        const real = await files.real(to);
        if (seen.has(real)) continue;
        seen.add(real);
        const shown = files.sandbox.display(real!).replace(/\\/g, "/");
        if (policyRefusal(shown)) out.push({ rel: shown, by: rel });
        else next.push(to);
      }
    }
    frontier = next;
  }
  return out;
}

/** "r.txt", "r.txt or b.json", "r.txt, b.json or 3 more files". */
export function unreadNames(us: readonly UnreadImport[], last = "or"): string {
  const names = us.slice(0, us.length > 3 ? 2 : 3).map((u) => dp(u.rel));
  if (us.length > 3) names.push(`${us.length - 2} more files`);
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} ${last} ${names[names.length - 1]!}`;
}

/** "r.txt imports it", with the verb to fit. */
export const ifImported = (us: readonly UnreadImport[], what: string): string => `${unreadNames(us)} ${us.length > 3 ? "import" : "imports"} ${what}`;

/** "CLAUDE.md imports it, and asitis doesn't open it", for the files unreadNames named. */
export function unreadBy(us: readonly UnreadImport[]): string {
  const by = new Set(us.map((u) => u.by));
  return us.length === 1 ? `${dp(us[0]!.by)} imports that file, and asitis doesn't open it` : `${by.size === 1 ? `${dp(us[0]!.by)} imports` : "Files that load import"} those, and asitis doesn't open them`;
}
