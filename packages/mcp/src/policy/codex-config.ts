// Read policy and scanner for a project's own .codex/config.toml.
//
// Codex CLI 0.179.0 (codex exec, macOS, 31 December 2026) takes project_doc_fallback_filenames and
// project_doc_max_bytes from it once the project is trusted, and both change which AGENTS.md text loads. So
// the load models read files named exactly .codex/config.toml, 256 KB at most, and keep those two values
// plus whether two keys that send text of their own are set. Nothing else in the file is kept or shown.

import type { ReadPolicy } from "../paths.js";

export const CODEX_CONFIG_FILE = ".codex/config.toml";

export const CODEX_CONFIG_POLICY: ReadPolicy = {
  readClass: "codex-config",
  label: "Codex project config files",
  maxBytes: 256 * 1024,
  refusal: (relPosix) => (relPosix === CODEX_CONFIG_FILE || relPosix.endsWith(`/${CODEX_CONFIG_FILE}`) ? null : `${relPosix} is not a project's ${CODEX_CONFIG_FILE}`),
};

const NAMES = "project_doc_fallback_filenames";
const MAX = "project_doc_max_bytes";
/** Keys whose text Codex sends to the model beside AGENTS.md. */
const SENDS = ["developer_instructions", "model_instructions_file"];

export interface CodexConfigText {
  /** "broken": not TOML this scanner can follow. "wrong-type": Codex stops with an error on the key in `key`. */
  how: "ok" | "broken" | "wrong-type";
  key?: string;
  names?: string[];
  max?: number;
  sends: string[];
}

class Broken extends Error {}

/** The end of the string that starts at `at`, past its closing quotes. */
function stringEnd(s: string, at: number): number {
  const q = s[at]!;
  const long = s.startsWith(q.repeat(3), at);
  for (let i = at + (long ? 3 : 1); i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && q === '"') i++;
    else if (c === "\n" && !long) break;
    else if (c === q) {
      if (!long) return i + 1;
      if (s.startsWith(q.repeat(3), i)) {
        // Up to two more quotes can belong to the text: """a""""".
        let end = i + 3;
        while (end < i + 5 && s[end] === q) end++;
        return end;
      }
    }
  }
  throw new Broken();
}

/** The text of a string literal. */
function stringText(raw: string): string {
  const long = raw.length >= 6 && raw.startsWith(raw[0]!.repeat(3));
  const inner = long ? raw.slice(3, -3).replace(/^\r?\n/, "") : raw.slice(1, -1);
  if (raw[0] === "'") return inner;
  return inner.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|(["\\]))/g, (all, u?: string, U?: string, c?: string) => {
    if (c) return c;
    const code = parseInt((u ?? U)!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

const lineEnd = (s: string, at: number): number => {
  const nl = s.indexOf("\n", at);
  return nl < 0 ? s.length : nl;
};

/** Past spaces, and past line ends and comments too when `lines` is set. */
function skipSpace(s: string, at: number, lines: boolean): number {
  let i = at;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === " " || c === "\t" || (c === "\r" && s[i + 1] === "\n")) continue;
    if (lines && c === "\n") continue;
    if (lines && c === "#") {
      i = lineEnd(s, i) - 1;
      continue;
    }
    break;
  }
  return i;
}

/** The end of the value that starts at `at`. Counts brackets instead of recursing, so depth costs nothing. */
function valueEnd(s: string, at: number): number {
  let depth = 0;
  let i = at;
  while (i < s.length) {
    const c = s[i]!;
    if (c === '"' || c === "'") {
      i = stringEnd(s, i);
      if (!depth) return i;
      continue;
    }
    if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      if (--depth < 0) throw new Broken();
      if (!depth) return i + 1;
    } else if (c === "#") {
      if (!depth) return i;
      i = lineEnd(s, i);
      continue;
    } else if (c === "\n" && !depth) return i;
    i++;
  }
  if (depth) throw new Broken();
  return i;
}

/** The strings of an array, or null when it holds something else. */
function strings(raw: string): string[] | null {
  if (raw[0] !== "[") return null;
  const out: string[] = [];
  for (let i = skipSpace(raw, 1, true); ; ) {
    if (raw[i] === "]") return out;
    if (raw[i] !== '"' && raw[i] !== "'") return null;
    const end = stringEnd(raw, i);
    out.push(stringText(raw.slice(i, end)));
    i = skipSpace(raw, end, true);
    if (raw[i] === ",") i = skipSpace(raw, i + 1, true);
    else if (raw[i] !== "]") throw new Broken();
  }
}

/** A whole number that isn't negative, in any spelling TOML has, or null. */
function wholeNumber(raw: string): number | null {
  if (!/^(?:\+?(?:0|[1-9](?:_?\d)*)|0x[\da-fA-F](?:_?[\da-fA-F])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*)$/.test(raw)) return null;
  return Number(raw.replace(/[_+]/g, ""));
}

const BARE = /[A-Za-z0-9_-]/;

/** The top-level keys of a config.toml that bear on AGENTS.md. Linear, and stops at the first table. */
export function parseCodexConfig(text: string): CodexConfigText {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: CodexConfigText = { how: "ok", sends: [] };
  try {
    for (let i = skipSpace(s, 0, true); i < s.length; i = skipSpace(s, i, true)) {
      if (s[i] === "[") break;
      let key: string | null = null;
      for (let part = 0; ; part++) {
        const from = i;
        let name: string;
        if (s[i] === '"' || s[i] === "'") name = stringText(s.slice(from, (i = stringEnd(s, i))));
        else {
          while (i < s.length && BARE.test(s[i]!)) i++;
          name = s.slice(from, i);
        }
        if (i === from) throw new Broken();
        key = part ? null : name;
        i = skipSpace(s, i, false);
        if (s[i] !== ".") break;
        i = skipSpace(s, i + 1, false);
      }
      if (s[i] !== "=") throw new Broken();
      i = skipSpace(s, i + 1, false);
      const end = valueEnd(s, i);
      const raw = s.slice(i, end).trim();
      const quoted = raw[0] === '"' || raw[0] === "'" || raw[0] === "[" || raw[0] === "{";
      if (!raw || (!quoted && !/^[\w+.:-]+(?: [\w+.:-]+)?$/.test(raw)) || (/ /.test(raw) && !quoted && !/^\d{4}-/.test(raw))) throw new Broken();
      if (key === NAMES || key === MAX) {
        if (key === NAMES ? out.names : out.max !== undefined) throw new Broken(); // the same key twice
        const names = key === NAMES ? strings(raw) : null;
        const max = key === MAX ? wholeNumber(raw) : null;
        if (names) out.names = names;
        else if (max !== null) out.max = max;
        else return { how: "wrong-type", key, sends: out.sends };
      } else if (key !== null && SENDS.includes(key)) out.sends.push(key);
      i = skipSpace(s, end, false);
      if (i < s.length && s[i] !== "\n" && s[i] !== "#") throw new Broken();
    }
  } catch (e) {
    if (!(e instanceof Broken)) throw e;
    return { how: "broken", sends: [] };
  }
  return out;
}
