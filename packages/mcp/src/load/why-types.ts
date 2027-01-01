// What asitis why says about one file, before it is put into words for a terminal, a model or JSON.

import type { ToolId } from "./types.js";

/**
 * - yes: it loads when the session starts.
 * - later: it loads during the session, and the detail says when.
 * - not-now: it loads for files matching a pattern, and no file here matches.
 * - depends: on a setting, an approval, a choice or a file system asitis can't see; the detail names it.
 * - no: it doesn't load, on positive evidence (the plan skips it with a reason, the vendor's docs or
 *   source say so, or a run of the real tool showed it).
 * - unknown: none of the above. A file missing from a plan is this, never "no".
 */
export type Answer = "yes" | "later" | "not-now" | "depends" | "no" | "unknown";

/** documented: vendor docs or source. tested: seen in a run of the real tool. assumed: neither. */
export type Ground = "documented" | "tested" | "assumed";

export interface Verdict {
  answer: Answer;
  /** One plain sentence part, no final period. File names in it are already escaped (dp). */
  detail: string;
  /** Left out for unknown. */
  basis?: Ground;
  source?: string;
  /** The file that imports it, when that is why it loads. */
  importer?: string;
  patterns?: readonly string[];
  /** Files the patterns match now; null when that can't be counted. */
  matches?: number | null;
  /** Nothing is known to load it, but a file asitis doesn't open could import it. */
  maybe?: true;
  /**
   * Copilot only, and only when it differs: this verdict is Copilot CLI's, as run, and `other` is what the
   * docs of VS Code and the cloud agent say, which weren't tested.
   */
  other?: OtherSurfaces;
}

export interface OtherSurfaces {
  surfaces: readonly string[];
  answer: Answer;
  detail: string;
  basis: Ground;
  source: string;
  matches?: number | null;
}

export interface WhyRow extends Verdict {
  tool: ToolId;
}

export interface WhyReport {
  /** Root-relative path of the file asked about. */
  file: string;
  /** Root-relative start folder ("" for the root). */
  from: string;
  rows: WhyRow[];
  /** The same question for a session started in the file's own folder: only agents whose answer changes. */
  own?: { from: string; rows: WhyRow[] };
  /** Said before the rows: a pattern that matches nothing, or that agents don't load this kind of file. */
  headline?: string;
  /** Problems in the file itself that change what an agent gets from it. */
  problems: string[];
  fix?: string;
  /** Limits of this answer: a walk cut short. */
  notes: string[];
}

export const yes = (detail: string, basis: Ground, source: string): Verdict => ({ answer: "yes", detail, basis, source });
export const no = (detail: string, basis: Ground, source: string): Verdict => ({ answer: "no", detail, basis, source });
export const later = (detail: string, basis: Ground, source: string): Verdict => ({ answer: "later", detail, basis, source });
export const depends = (detail: string, basis: Ground, source: string): Verdict => ({ answer: "depends", detail, basis, source });
export const unknown = (detail: string): Verdict => ({ answer: "unknown", detail });
