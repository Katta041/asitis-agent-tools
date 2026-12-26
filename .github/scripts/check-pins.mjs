// Every version our docs and plugin configs pin has to be on npm. Merging a release before it's
// published breaks the README's commands and new Codex and Cursor plugin installs (0.4.13 to 0.4.15,
// and 0.4.17 for eight hours). Run from the repository root: node .github/scripts/check-pins.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const REGISTRY = process.env.PINS_REGISTRY ?? "https://registry.npmjs.org";
const PIN = /(?<![\w./-])(@asitis\/mcp|asitis)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/g;
const SKIP = /(^|\/)(CHANGELOG\.md|package-lock\.json)$|^packages\/mcp\/(test|src)\/|^test-fixtures\/|\/server\//;

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter((f) => /(\.(md|json|ya?ml|toml)|VERSION)$/.test(f) && !SKIP.test(f));

const pins = new Map();
for (const file of files) {
  for (const [, name, version] of readFileSync(file, "utf8").matchAll(PIN)) {
    const key = `${name}@${version}`;
    if (!pins.has(key)) pins.set(key, { name, version, files: new Set() });
    pins.get(key).files.add(file);
  }
}
for (const name of ["@asitis/mcp", "asitis"]) {
  if (![...pins.values()].some((p) => p.name === name)) {
    console.error(`No pinned version of ${name} found. If the docs changed how they install it, update this script.`);
    process.exit(2);
  }
}

// true or false when npm answers, null when it doesn't.
async function published(name, version) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(`${REGISTRY}/${name.replace("/", "%2f")}/${version}`, { signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) return false;
      if (res.ok) return (await res.json()).version === version;
    } catch {
      // Network trouble. Try again below.
    }
    if (attempt < 4) await new Promise((r) => setTimeout(r, attempt * 1000));
  }
  return null;
}

let missing = false;
let unknown = false;
for (const [key, { name, version, files: where }] of pins) {
  const ok = await published(name, version);
  if (ok) console.log(`${key} is on npm (${where.size} files)`);
  else if (ok === null) {
    unknown = true;
    console.error(`Couldn't reach npm to check ${key}. Re-run this job.`);
  } else {
    missing = true;
    console.error(`${key} is not on npm, and these files tell people to install it: ${[...where].join(", ")}`);
  }
}
if (missing) console.error("Publish it first, wait until npm lists it, then re-run this job and merge.");
process.exit(missing ? 1 : unknown ? 2 : 0);
