// Which of the files Claude Code imports and asitis doesn't open could bring in more.
//
// Not a folder, and not an empty file. Not a manifest, lock file or compiler config either: tools write those,
// and nobody puts an @import in one. asitis can't check that. package.json is read only with include "config",
// for its script names, and the others never (policy/project-files.ts). Any other .json could be notes, so it counts.

import path from "node:path";

const TOOL_FILE = /^(?:(?:package|composer|deno|jsr|bower|lerna|nx|turbo|rush|vercel|angular|biome|app|project|manifest|components|renovate|firebase|wrangler|nest-cli|npm-shrinkwrap)\.json|(?:[\w.-]+[-.])?lock(?:file)?(?:\.(?:json|ya?ml|toml))?|[\w.-]+\.lock|[tj]sconfig(?:[.-][\w.-]+)?\.json|[\w.-]+\.config\.json|\.[\w-]+rc\.json|go\.(?:sum|mod))$/i;

/** Whether what's in this file could be an import. `probe` is what Sandbox.probe said about it. */
export const couldHoldImports = (rel: string, probe: { file?: boolean; size?: number }): boolean => probe.file === true && probe.size !== 0 && !TOOL_FILE.test(path.posix.basename(rel));
