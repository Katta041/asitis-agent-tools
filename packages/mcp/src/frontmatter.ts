// YAML frontmatter detection with the line-1 rule, then a bounded YAML parse.

import { parseDocument } from "yaml";
import { claudeFields } from "./claude-fields.js";
import type { Kind } from "./kinds.js";
import { CAPS } from "./limits.js";
import type { LineIndex } from "./text.js";
import { copilotFields } from "./load/copilot-fields.js";

export type FrontmatterProblem =
  | { rule: "frontmatter-bom"; line: number; message: string }
  | { rule: "frontmatter-not-line-1"; line: number; message: string }
  | { rule: "frontmatter-unclosed"; line: number; message: string }
  | { rule: "frontmatter-yaml"; line: number; message: string; recovered?: boolean }
  | { rule: "frontmatter-not-mapping"; line: number; message: string }
  | { rule: "frontmatter-too-large"; line: number; message: string }
  | { rule: "frontmatter-value-cut"; line: number; message: string };

export interface Frontmatter {
  /** True when a frontmatter block that tools will read starts on line 1. */
  present: boolean;
  /** 0-based first and last line of the block (the fences), when present or misplaced. */
  startLine: number;
  endLine: number;
  data: Record<string, unknown> | null;
  /** Line (1-based) of each top-level key, for messages. No prototype: a key named __proto__ or constructor is just a key. */
  keyLines: Record<string, number>;
  problems: FrontmatterProblem[];
}

const isFence = (s: string): boolean => {
  if (!s.startsWith("---")) return false;
  for (let i = 3; i < s.length; i++) if (s.charCodeAt(i) !== 32 && s.charCodeAt(i) !== 9) return false;
  return true;
};


/** The files whose frontmatter Claude Code parses itself, with the retry below. */
const CLAUDE_FRONTMATTER: ReadonlySet<Kind> = new Set<Kind>(["skill", "claude-command", "claude-agent", "claude-rule"]);

/** The finding for YAML that fails to parse here but that Claude Code reads (claude-fields.ts), or null. */
function readAnyway(kind: Kind | undefined, text: string, lines: LineIndex, msg: string, line: number): FrontmatterProblem | null {
  if (!kind || !CLAUDE_FRONTMATTER.has(kind)) return null;
  const c = claudeFields(text, lines);
  if (c.how !== "read" && c.how !== "retried") return null;
  const strictReader =
    kind === "skill"
      ? "a reader with a strict YAML parser (another Agent Skills reader, a skill upload) may drop the name and description"
      : "another tool that reads this file with a strict YAML parser may drop these fields";
  const how = c.how === "retried"
    ? `a value has ": " or a YAML character such as [ or * in it without quotes. Claude Code still reads it (it retries with the value quoted), but ${strictReader}, so put the value in double quotes`
    : /Map keys must be unique/.test(msg)
      ? `the same key is there twice. Claude Code takes the last one, but ${strictReader}, so keep one of them`
      : `Claude Code still reads it, but ${strictReader}, so fix the YAML`;
  return { rule: "frontmatter-yaml", line, recovered: true, message: `Frontmatter YAML does not parse (${msg}): ${how}` };
}

/**
 * The finding for a .instructions.md block that fails to parse here but that Copilot CLI reads line by line
 * (1.0.129, run 31 December 2026): an applyTo glob that starts with a star and has no quotes. Nobody has checked VS Code on it.
 */
function copilotReadsAnyway(kind: Kind | undefined, lines: LineIndex, msg: string, line: number): FrontmatterProblem | null {
  if (kind !== "copilot-scoped") return null;
  const f = copilotFields({ lines });
  const key = f.values.applyTo?.length ? "applyTo" : f.values.paths?.length ? "paths" : null;
  if (!key) return null;
  // On the line 0.5.1 reported it, so a saved baseline still hides it.
  return { rule: "frontmatter-yaml", line, recovered: true, message: `Frontmatter YAML does not parse (${msg}). Copilot CLI 1.0.129 still reads ${key} here (tested), but VS Code or another YAML reader may not, so put the value in quotes` };
}

/** Where Claude Code sees the end of the block somewhere else than on its own --- line, and gets other fields for it. */
function endsElsewhere(kind: Kind | undefined, text: string, lines: LineIndex, out: Frontmatter): FrontmatterProblem | null {
  if (!kind || !CLAUDE_FRONTMATTER.has(kind) || !out.data) return null;
  const c = claudeFields(text, lines);
  const lost = kind === "claude-rule" ? "so this rule loads as if it had no paths" : kind === "claude-agent" ? "so it doesn't load this subagent" : "so it doesn't see the description";
  if (c.how === "none") {
    const keys = kind === "claude-rule" ? ["paths"] : ["description", "name"];
    if (!keys.some((k) => out.data![k] !== undefined)) return null;
    return { rule: "frontmatter-unclosed", line: out.endLine + 1, message: `Frontmatter ends with "...", and Claude Code only takes --- as the end, ${lost}. End it with ---` };
  }
  const at = lines.lineOf(Math.max(0, c.bodyAt - 1));
  if (at >= out.endLine || JSON.stringify(c.data) === JSON.stringify(out.data)) return null;
  return { rule: "frontmatter-yaml", line: at + 1, message: `Claude Code takes the first --- it finds as the end of the frontmatter, and there's one inside line ${at + 1}. What comes after it on that line and the fields below it are lost. Write it another way, such as with one dash` };
}

/** What goes wrong when a file's frontmatter does not parse, in the words of the tool that reads it. */
function unreadable(kind: Kind | undefined): string {
  switch (kind) {
    case "skill":
      return "Claude Code lists the skill by the first line of its text and not its description, and other skill readers may skip it, so fix the YAML";
    case "claude-command":
      return "Claude Code reads none of this command's fields, so fix the YAML";
    case "claude-agent":
      return "Claude Code doesn't load a subagent without a name and a description it can read, so fix the YAML";
    case "claude-rule":
      return "Claude Code ignores all of it and loads the rule as if it had no paths, so fix the YAML";
    case "cursor-rule":
      return "Cursor may not read this rule's description, globs or alwaysApply, so fix the YAML";
    case "copilot-scoped":
    case "prompt-file":
      return "VS Code may not read these fields, so fix the YAML";
    case "windsurf-rule":
      return "Windsurf may not read these fields, so fix the YAML";
    case "kiro-steering":
      return "Kiro may not read this file's inclusion mode, so fix the YAML";
    case "memory-topic":
      return "Claude Code may not read this memory's name, description or type, so fix the YAML";
    default:
      return "Tools that read this frontmatter may not see these fields, so fix the YAML";
  }
}

/**
 * Cursor writes `globs: *.ts,*.tsx` without quotes and reads it back as a string, but to YAML
 * a leading `*` is an alias. For Cursor rules only, such a value is quoted before parsing.
 */
function cursorGlobLine(line: string): string {
  const m = /^(globs\s*:\s*)([^\s"'[{|>#&!%@`][^\n]*)$/.exec(line);
  if (!m || !/^\*|,/.test(m[2]!)) return line;
  return `${m[1]}${JSON.stringify(m[2]!.trimEnd())}`;
}

export function readFrontmatter(lines: LineIndex, kind?: Kind): Frontmatter {
  const out: Frontmatter = { present: false, startLine: -1, endLine: -1, data: null, keyLines: Object.create(null) as Record<string, number>, problems: [] };
  if (lines.count === 0) return out;
  let first = lines.line(0);
  const bom = first.charCodeAt(0) === 0xfeff;
  if (bom) first = first.slice(1);

  let open = -1;
  if (isFence(first)) {
    open = 0;
    if (bom) {
      out.problems.push({
        rule: "frontmatter-bom",
        line: 1,
        message: "A byte order mark (BOM) comes before the opening ---. Some tools will not see this frontmatter; save the file as UTF-8 without BOM if a tool ignores it",
      });
    }
  } else {
    // Frontmatter-looking block after blank lines: tools that apply the line-1 rule ignore it.
    for (let i = 0; i < Math.min(lines.count, 20); i++) {
      const l = i === 0 ? first : lines.line(i);
      if (l.trim() === "") continue;
      if (isFence(l) && i > 0) {
        let close = -1;
        for (let j = i + 1; j < Math.min(lines.count, i + 200); j++) if (isFence(lines.line(j))) { close = j; break; }
        if (close > i + 1 && /^[A-Za-z_][\w-]*\s*:/.test(lines.line(i + 1))) {
          out.startLine = i;
          out.endLine = close;
          out.problems.push({
            rule: "frontmatter-not-line-1",
            line: i + 1,
            message: `Frontmatter starts on line ${i + 1}, not line 1. Claude Code and most tools read frontmatter only when --- is the first line, so these fields are ignored and the block is treated as content`,
          });
        }
      }
      break;
    }
    return out;
  }

  let close = -1;
  let bytes = 0;
  for (let j = open + 1; j < lines.count; j++) {
    const l = lines.line(j);
    bytes += l.length + 1;
    if (bytes > CAPS.maxFrontmatterBytes) break;
    if (isFence(l) || l === "...") { close = j; break; }
  }
  if (close < 0) {
    if (bytes > CAPS.maxFrontmatterBytes) {
      // Claude Code 2.1.340 changelog: skills, commands and agents from a project or plugin "not load if the
      // frontmatter at the top of their file is over 64 KB; /status names the file".
      const claudeItem = kind === "skill" || kind === "claude-command" || kind === "claude-agent";
      out.problems.push({ rule: "frontmatter-too-large", line: 1, message: `Frontmatter is larger than ${CAPS.maxFrontmatterBytes} bytes or never closes; it was not parsed${claudeItem ? ". If it really is over 64 KB, Claude Code 2.1.340 and later doesn't load this file at all (/status names it), so move the long values into the body" : ""}` });
    } else if (kind && CLAUDE_FRONTMATTER.has(kind) && claudeFields(lines.text, lines).how !== "none") {
      const c = claudeFields(lines.text, lines);
      const at = lines.lineOf(Math.max(0, c.bodyAt - 1)) + 1;
      if (c.how === "failed" || c.how === "unsure") out.problems.push({ rule: "frontmatter-yaml", line: at, message: `Claude Code takes the --- in line ${at} as the end of the frontmatter, and what's above it doesn't parse as YAML. ${unreadable(kind)}, and put --- on a line of its own` });
      else out.problems.push({ rule: "frontmatter-yaml", line: at, recovered: true, message: `The frontmatter has no --- on a line of its own at the end. Claude Code takes the one in line ${at}, but another reader may not see any of it, so give it its own line` });
    } else {
      out.problems.push({ rule: "frontmatter-unclosed", line: 1, message: "Frontmatter opens with --- on line 1 but never closes with ---. Tools will treat the whole file as frontmatter or ignore it" });
    }
    return out;
  }
  out.present = true;
  out.startLine = open;
  out.endLine = close;
  const yamlText: string[] = [];
  for (let j = open + 1; j < close; j++) yamlText.push(kind === "cursor-rule" ? cursorGlobLine(lines.line(j)) : lines.line(j));
  const src = yamlText.join("\n");
  // prettyErrors fills linePos (1-based within the YAML text); without it every error fell back to line 1.
  const doc = parseDocument(src, { uniqueKeys: true, prettyErrors: true, strict: true });
  if (doc.errors.length > 0) {
    const e = doc.errors[0]!;
    const lineInFm = Math.min(Math.max(e.linePos?.[0]?.line ?? 1, 1), Math.max(close - open - 1, 1));
    const msg = (e.message.split("\n")[0] ?? "parse error").replace(/\s+at line \d+, column \d+:?$/, "");
    const retried = readAnyway(kind, lines.text, lines, msg, open + 1 + lineInFm) ?? copilotReadsAnyway(kind, lines, msg, open + 1 + lineInFm);
    if (retried) {
      out.problems.push(retried);
      return out;
    }
    out.problems.push({
      rule: "frontmatter-yaml",
      line: open + 1 + lineInFm,
      message: `Frontmatter YAML does not parse (${msg}). ${kind && CLAUDE_FRONTMATTER.has(kind) && claudeFields(lines.text, lines).how === "unsure" ? "asitis can't say whether Claude Code reads it, so fix the YAML" : unreadable(kind)}`,
    });
    return out;
  }
  let data: unknown;
  try {
    data = doc.toJS({ maxAliasCount: 50 });
  } catch (err) {
    // "paths: **/*.ts" parses as an alias that points nowhere, which fails only here.
    const cause = (err as Error).message.split("\n")[0]!;
    const retried = readAnyway(kind, lines.text, lines, cause, open + 1) ?? copilotReadsAnyway(kind, lines, cause, open + 1);
    out.problems.push(retried ?? { rule: "frontmatter-yaml", line: open + 1, message: `Frontmatter YAML could not be evaluated (${(err as Error).message.split("\n")[0]}). ${unreadable(kind)}` });
    return out;
  }
  if (data === null || data === undefined) {
    out.data = {};
    return out;
  }
  if (typeof data !== "object" || Array.isArray(data)) {
    out.problems.push({ rule: "frontmatter-not-mapping", line: open + 2, message: "Frontmatter must be a YAML mapping of key: value pairs" });
    return out;
  }
  out.data = data as Record<string, unknown>;
  const early = endsElsewhere(kind, lines.text, lines, out);
  if (early) out.problems.push(early);
  for (let j = open + 1; j < close; j++) {
    const raw = lines.line(j);
    const m = /^([A-Za-z_][\w.-]*)\s*:/.exec(raw);
    if (!m || out.keyLines[m[1]!] !== undefined) continue;
    out.keyLines[m[1]!] = j + 1;
    // "description: Use for A #1 and B": YAML reads " #1 and B" as a comment and drops it.
    const value = raw.slice(m[0].length).trim();
    const hash = value.indexOf(" #");
    const parsed = Object.hasOwn(out.data, m[1]!) ? out.data[m[1]!] : undefined;
    // A comment set off the way people write one on purpose is left alone: two or more spaces before
    // the "#", or a comment in capitals or starting NOTE, TODO or FIXME ("scope: ~/.claude/**  #
    // DOCUMENTATION ONLY", Yeachan-Heo/oh-my-claudecode, top-1,000 sample, 23 Dec 2026).
    const comment = hash > 0 ? value.slice(hash + 2).trimStart() : "";
    const deliberate = hash > 0 && (value[hash - 1] === " " || value[hash - 1] === "\t" || /^(?:NOTE|TODO|FIXME|XXX|HACK)\b|^[A-Z][A-Z0-9_]+(?:[\s-]+[A-Z0-9_]+)*\b(?![a-z])/.test(comment));
    if (hash > 0 && !deliberate && !/^["'[{|>&*!]/.test(value) && typeof parsed === "string" && parsed.length < value.length) {
      const dropped = value.slice(hash + 1).trim();
      out.problems.push({
        rule: "frontmatter-value-cut",
        line: j + 1,
        message: `The value of ${m[1]} stops before " #": YAML reads ${JSON.stringify(dropped.length > 60 ? dropped.slice(0, 60) + "..." : dropped)} as a comment and drops it. Put the value in quotes to keep it`,
      });
    }
  }
  return out;
}
