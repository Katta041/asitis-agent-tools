// Read policy for a skill's agents/openai.yaml, the file Codex takes a skill's invocation policy from.
// skill-field-ignored reads it to tell whether a skill marked manual-only for other tools is
// manual-only in Codex too. Only files named exactly agents/openai.yaml, up to 64 KB, and only
// whether allow_implicit_invocation is set: nothing from the file is echoed.

import type { ReadPolicy } from "../paths.js";

/** Relative to the skill's folder (SKILLS_METADATA_DIR and SKILLS_METADATA_FILENAME in codex-rs/ext/skills). */
export const CODEX_SKILL_FILE = "agents/openai.yaml";

export const CODEX_SKILL_POLICY: ReadPolicy = {
  readClass: "codex-skill",
  label: "Codex skill metadata files",
  maxBytes: 64 * 1024,
  refusal: (relPosix) => (relPosix === CODEX_SKILL_FILE || relPosix.endsWith(`/${CODEX_SKILL_FILE}`) ? null : `${relPosix} is not a skill's ${CODEX_SKILL_FILE}; this server reads no other YAML files`),
};

/**
 * Whether the file sets allow_implicit_invocation, in block or flow YAML, to anything. An explicit
 * true counts: the author has decided what Codex may do with the skill.
 */
export function setsImplicitInvocation(text: string): boolean {
  return text.split(/\r?\n/).some((l) => {
    const at = l.indexOf("allow_implicit_invocation");
    if (at < 0 || l.trimStart().startsWith("#")) return false;
    return /^["']?\s{0,20}:\s{0,20}[^\s#]/.test(l.slice(at + "allow_implicit_invocation".length));
  });
}

/** Whether the file sets allow_implicit_invocation to false, so Codex uses the skill only when you name it. */
export function implicitInvocationOff(text: string): boolean {
  return text.split(/\r?\n/).some((l) => {
    const at = l.indexOf("allow_implicit_invocation");
    if (at < 0 || l.trimStart().startsWith("#")) return false;
    return /^["']?\s{0,20}:\s{0,20}(?:false|False|FALSE)(?![\w-])/.test(l.slice(at + "allow_implicit_invocation".length));
  });
}
