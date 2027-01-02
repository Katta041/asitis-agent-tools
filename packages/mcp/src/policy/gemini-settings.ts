// Read policy and reader for .gemini/settings.json, which decides what Gemini CLI loads: context.fileName adds
// names to GEMINI.md, and three more keys move where it looks.
//
// Settings files can hold tokens (mcpServers env, headers), so only the keys below are kept, nothing else is
// ever shown, and a value that names an environment variable isn't repeated. .env files stay refused.
//
// Gemini CLI 0.74.1 (gemini -p, macOS, 31 December 2026): // and /* */ comments are fine. A trailing comma, a byte
// order mark or broken JSON stops it with an error, and so do a context.fileName that isn't text and an
// includeDirectories folder that doesn't exist. $NAME and ${NAME} come from the environment.

import type { ReadPolicy } from "../paths.js";

const SETTINGS = /(?:^|\/)\.gemini\/settings\.json$/;

export const GEMINI_SETTINGS_POLICY: ReadPolicy = {
  readClass: "gemini-settings",
  label: "Gemini CLI settings",
  maxBytes: 256 * 1024,
  refusal: (rel) => (SETTINGS.test(rel) ? null : `${rel} is not a .gemini/settings.json file; this server reads no other Gemini CLI settings`),
};

export interface GeminiSettings {
  /** Names in context.fileName. GEMINI.md always counts too. */
  names: string[];
  /** context.memoryBoundaryMarkers, [".git"] unless set. */
  markers: string[];
  /** context.includeDirectories, as written. */
  include: string[];
  /** context.importFormat is "flat": at launch each file is imported once. */
  flat: boolean;
  /** skills.disabled, lower-case. */
  disabled: string[];
  /** Keys whose value takes something from the environment, such as "context.fileName". Those values are left out. */
  env: string[];
  /** Keys with more values than asitis looks at. The rest are left out. */
  capped: string[];
  /** Why these can't be trusted: Gemini CLI wouldn't start, or asitis couldn't read the file. */
  problem?: string;
}

export const GEMINI_DEFAULTS: Readonly<GeminiSettings> = { names: [], markers: [".git"], include: [], flat: false, disabled: [], env: [], capped: [] };
/** Values used per key. A real file has two or three. */
const MAX_VALUES = 50;

/** Comments out, strings kept. One pass. */
function withoutComments(s: string): string {
  let out = "";
  let from = 0;
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === '"') {
      for (i++; i < s.length && s[i] !== '"'; i++) if (s[i] === "\\") i++;
      i++;
    } else if (c === "/" && (s[i + 1] === "/" || s[i + 1] === "*")) {
      const end = s[i + 1] === "/" ? s.indexOf("\n", i) : s.indexOf("*/", i + 2);
      out += s.slice(from, i);
      i = from = end < 0 ? s.length : s[i + 1] === "/" ? end : end + 2;
    } else i++;
  }
  return out + s.slice(from);
}

const own = (o: unknown, k: string): unknown => (o !== null && typeof o === "object" && !Array.isArray(o) && Object.hasOwn(o, k) ? (o as Record<string, unknown>)[k] : undefined);

export function parseGeminiSettings(text: string): GeminiSettings {
  const out: GeminiSettings = { ...GEMINI_DEFAULTS, env: [], capped: [] };
  let root: unknown;
  try {
    root = JSON.parse(withoutComments(text));
  } catch {
    return { ...out, problem: "it can't be parsed as JSON, and Gemini CLI 0.74.1 stops with an error on that" };
  }
  const context = own(root, "context");
  /** The text values of a list, or of one string, without the ones that come from the environment. */
  const list = (key: string, v: unknown): string[] => {
    const all = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && x.trim() !== "");
    const plain = all.filter((x) => !/\$(?:\w|\{)/.test(x));
    if (plain.length < all.length) out.env.push(key);
    if (plain.length > MAX_VALUES) out.capped.push(`${key} (${MAX_VALUES} of ${plain.length.toLocaleString("en-US")})`);
    return plain.slice(0, MAX_VALUES);
  };
  const name = own(context, "fileName");
  if (name && !(typeof name === "string" || (Array.isArray(name) && name.every((x) => typeof x === "string")))) out.problem = "context.fileName has to be text or a list of text, and Gemini CLI 0.74.1 stops with an error on anything else";
  else out.names = list("context.fileName", name).map((x) => x.trim());
  const markers = own(context, "memoryBoundaryMarkers");
  // Gemini CLI ignores an absolute marker and one with .. in it.
  if (Array.isArray(markers)) out.markers = list("context.memoryBoundaryMarkers", markers).filter((x) => !/^(?:[/\\]|[A-Za-z]:)|\.\./.test(x));
  out.include = list("context.includeDirectories", own(context, "includeDirectories"));
  out.flat = own(context, "importFormat") === "flat";
  out.disabled = list("skills.disabled", own(own(root, "skills"), "disabled")).map((x) => x.toLowerCase());
  return out;
}
