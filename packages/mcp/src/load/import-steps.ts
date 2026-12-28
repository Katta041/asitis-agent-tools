// Turns the files an @import brings in into steps of a load plan.

import type { ImportHit } from "./files.js";
import type { LoadStep } from "./types.js";

type Same = Pick<LoadStep, "trigger" | "when" | "scope" | "counted" | "basis" | "source">;

/** One step per import, all with the trigger of the file that imports them. */
export const importSteps = (hits: readonly ImportHit[], same: Same): LoadStep[] =>
  hits.map((h) => ({
    ...same,
    path: h.path,
    kind: h.overflow ? "overflow" : h.missingFrom || (h.tokens === 0 && /not counted/.test(h.note ?? "")) ? "missing" : "import",
    tokens: h.tokens,
    ...(h.via ? { via: h.via } : {}),
    ...(h.depth !== undefined ? { depth: h.depth } : {}),
    ...(h.note ? { note: h.note } : {}),
    ...(h.missingFrom ? { missingFrom: h.missingFrom } : {}),
  }));
