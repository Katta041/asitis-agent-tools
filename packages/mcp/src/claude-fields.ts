// The frontmatter of a rule, skill, command, subagent or CLAUDE.md, the way Claude Code reads it, which
// isn't the way a strict YAML reader does. From real sessions with 2.1.357 (macOS, 28 December 2026):
// 333 forms in rules, 73 in skills, 58 in commands and subagents, and 140 with CRLF or its LF twin, kept in test/data/claude-frontmatter-2.1.357.json.
// - It starts with --- on line 1 (a byte order mark before it is fine) and ends at the next ---, wherever
//   that is: "description: a --- b" ends it. A line with ... doesn't.
// - Tabs, and the same key twice (the last one counts), are fine.
// - When the YAML doesn't parse, every top-level value with ": " or a YAML character in it is put in
//   quotes and it's tried once more. When that fails too, there are no fields: a rule loads as if it had no
//   paths, a skill is listed by its first line, a subagent isn't there.
// - With CRLF line ends the second try works for some values and not for others (crlfRetry below).
// - Over 64 KB counts as no fields in a rule.

import { parseDocument } from "yaml";
import { CAPS } from "./limits.js";

export interface ClaudeFields {
  /** none: no frontmatter. failed: there is some, and it gives no fields. unsure: the runs don't settle it. */
  how: "read" | "retried" | "none" | "failed" | "unsure";
  /** The fields, empty when there are none. */
  data: Record<string, unknown>;
  /** Over 64 KB. A rule loads without fields; a skill, command or subagent isn't there at all. */
  tooLarge?: boolean;
  /** Offset where the text after the frontmatter starts. */
  bodyAt: number;
}

const TOP_LEVEL_VALUE = /^([A-Za-z_-]{1,200}):[ \t]+(\S[^\n]*)$/;
const NEEDS_QUOTES = /[{}[\]*&#!|>%@`]|: /;
const FULLY_QUOTED = /^(?:"[^\n]*"|'[^\n]*')$/;

/** Where the frontmatter's text is, or null when there's none. */
function block(text: string): { from: number; to: number; end: number } | null {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (!text.startsWith("---", start)) return null;
  let i = start + 3;
  // Blank to the end of the line; more blank lines after it belong to the opening too.
  while (i < text.length && text[i] !== "\n") { if (!/\s/.test(text[i]!)) return null; i++; }
  if (i >= text.length) return null;
  const from = i + 1;
  const to = text.indexOf("---", from);
  if (to < 0) return null;
  let end = to + 3;
  while (end < text.length && text[end] !== "\n" && /\s/.test(text[end]!)) end++;
  return { from, to, end: text[end] === "\n" ? end + 1 : to + 3 };
}

function parse(yaml: string): Record<string, unknown> {
  // A document marker in the middle makes it more than one document, which it doesn't take.
  if (/^\.\.\.\s*$/m.test(yaml)) throw new Error("document marker");
  const doc = parseDocument(yaml.replace(/^\t+/gm, (s) => "  ".repeat(s.length)), { uniqueKeys: false, strict: true, logLevel: "silent" });
  if (doc.errors.length) throw doc.errors[0]!;
  const v: unknown = doc.toJS({ maxAliasCount: 50 });
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

const quoted = (yaml: string): string =>
  yaml.split("\n").map((l) => {
    const m = TOP_LEVEL_VALUE.exec(l);
    const value = m?.[2]!.trimEnd();
    return !m || !value || FULLY_QUOTED.test(value) || !NEEDS_QUOTES.test(value) ? l : `${m[1]}: ${JSON.stringify(value)}`;
  }).join("\n");

/**
 * Whether the second try works in a file with CRLF line ends. The values that did: "a: b", "@x", "**\/*.ts", "*.ts",
 * "{a,b}/c", "[file] [n]". The other values with a bracket, a star, a | or a > in front that were run gave no fields,
 * and I don't know why, so those are left open.
 */
const crlfRetry = (yaml: string): boolean =>
  yaml.split("\n").every((l) => {
    const v = TOP_LEVEL_VALUE.exec(l)?.[2]!.trimEnd();
    return !v || FULLY_QUOTED.test(v) || !/^[[{*|>]/.test(v) || /^\*[*.]/.test(v) || /^\{[^{}]*\}[^\n]/.test(v) || /^\[[^[\]]*\](?: \[[^[\]]*\])+$/.test(v) || plain(v);
  });
/** A value that's right as it stands, so the second try has nothing to do for it. */
const plain = (v: string): boolean => { if (v.startsWith("*")) return false; try { return !parseDocument(v, { logLevel: "silent" }).errors.length; } catch { return false; } };

const cache = new WeakMap<object, ClaudeFields>();

/** `key` is any object that lives as long as the text, such as the file's line index. */
export function claudeFields(text: string, key?: object): ClaudeFields {
  const had = key && cache.get(key);
  if (had) return had;
  const out = read(text);
  if (key) cache.set(key, out);
  return out;
}

function read(text: string): ClaudeFields {
  const b = block(text);
  if (!b) return { how: "none", data: {}, bodyAt: 0 };
  if (Buffer.byteLength(text.slice(b.from, b.to)) > CAPS.maxFrontmatterBytes) return { how: "failed", data: {}, tooLarge: true, bodyAt: b.end };
  const yaml = text.slice(b.from, b.to).replace(/\r\n/g, "\n");
  try {
    return { how: "read", data: parse(yaml), bodyAt: b.end };
  } catch {
    try {
      const data = parse(quoted(yaml));
      if (/\r\n/.test(text.slice(b.from, b.to)) && !crlfRetry(yaml)) return { how: "unsure", data: {}, bodyAt: b.end };
      return { how: "retried", data, bodyAt: b.end };
    } catch {
      // A value that starts with a comma: our parser refuses it and Claude Code's doesn't.
      return { how: /^[^\n:]*:[ \t]+,/m.test(yaml) ? "unsure" : "failed", data: {}, bodyAt: b.end };
    }
  }
}
