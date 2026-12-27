// Every version our docs and plugin configs pin has to be on npm, and every tag they use has to exist.
// Merging a release before it's published breaks the README's commands and new Codex and Cursor plugin
// installs (0.4.13 to 0.4.15, and 0.4.17 for eight hours). Run from the repository root:
// node .github/scripts/check-pins.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const REGISTRY = process.env.PINS_REGISTRY ?? "https://registry.npmjs.org";
const PIN = /(?<![\w./-])(@asitis\/mcp|asitis)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/g;
/** The Action and the pre-commit hook are pinned to a git tag instead. */
const TAG = /(?<=Katta041\/asitis-agent-tools@|^\s*rev: )v\d+\.\d+\.\d+(?![\w.-])/gm;
const REPO = "https://github.com/Katta041/asitis-agent-tools";
const SKIP = /(^|\/)(CHANGELOG\.md|package-lock\.json)$|^packages\/mcp\/(test|src)\/|^test-fixtures\/|\/server\//;

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter((f) => /(\.(md|json|ya?ml|toml)|VERSION)$/.test(f) && !SKIP.test(f));

const pins = new Map();
const tags = new Map();
for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const [tag] of text.matchAll(TAG)) tags.set(tag, [...(tags.get(tag) ?? []), file]);
  for (const [, name, version] of text.matchAll(PIN)) {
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

if (!tags.size) {
  console.error("No pinned tag of the Action found. If the docs changed how they use it, update this script.");
  process.exit(2);
}

// true or false when npm answers, null when it doesn't.
async function published(name, version) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(`${REGISTRY}/${name.replaceAll("/", "%2f")}/${version}`, { signal: AbortSignal.timeout(15_000) });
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
try {
  const out = execFileSync("git", ["ls-remote", "--tags", process.env.PINS_REPO ?? REPO], { encoding: "utf8", timeout: 30_000 });
  const pushed = new Set([...out.matchAll(/refs\/tags\/(\S+?)(?:\^\{\})?$/gm)].map((m) => m[1]));
  for (const [tag, where] of tags) {
    if (pushed.has(tag)) console.log(`tag ${tag} exists (${new Set(where).size} files)`);
    else {
      missing = true;
      console.error(`Tag ${tag} doesn't exist, and these files use it: ${[...new Set(where)].join(", ")}`);
    }
  }
} catch {
  unknown = true;
  console.error("Couldn't read the tags from GitHub. Re-run this job.");
}
if (missing) console.error("Tag it and publish it first, wait until npm lists it, then re-run this job and merge.");
process.exit(missing ? 1 : unknown ? 2 : 0);
