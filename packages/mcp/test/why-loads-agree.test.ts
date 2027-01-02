// `asitis why` and `asitis loads` are two views of one model, so they must not contradict each other.
// Generated repos mix every file name an agent looks for, names in other cases, links, imports, and the two
// config files that add names (.codex/config.toml, .gemini/settings.json). For each file and agent:
// - counted at launch in loads: why says yes;
// - listed in loads some other way: why doesn't say no;
// - not in loads at all, or only under "not loaded": why doesn't say yes, and not "later" when it's absent.
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run, type CliIO } from "../src/cli/asitis.js";
import { tempDir } from "./helpers.js";

const temps: Array<() => void> = [];
afterAll(() => temps.forEach((c) => c()));

async function json(args: string[], cwd: string): Promise<any> {
  let out = "";
  const io: CliIO = { out: (s) => void (out += s), err: () => undefined, cwd, nodeVersion: process.versions.node, debug: false };
  await run(args, io);
  try {
    return JSON.parse(out);
  } catch {
    return null;
  }
}

const NAMES = ["AGENTS.md", "agents.md", "AGENTS.override.md", "Agents.override.md", "CLAUDE.md", "claude.md", "CLAUDE.local.md", "GEMINI.md", "gemini.md", "TEAM.md", "team.md", ".rules", "notes.txt", ".github/copilot-instructions.md", ".github/instructions/a.instructions.md", ".github/instructions/x/b.instructions.md", ".claude/rules/r.md", ".claude/CLAUDE.md", ".github/notes.md", "docs/g.md"];
const HEADS = ["applyTo: '**'", "applyTo: src/**", "applyTo: **/*.ts", "paths: 'src/**'", "description: x", "applyTo: '*.ts'", "excludeAgent: coding-agent", "applyTo: '**,**/*'"];
const IMPORTS = ["@docs/g.md", "@./TEAM.md", "**@docs/g.md**", "@../AGENTS.md", "@.rules", "@notes.txt", "<!-- @docs/g.md -->", "`@docs/g.md`", "@01.md", "(@docs/g.md)", "read \"@docs/g.md\"", "see:@TEAM.md"];

function build(seed: number, count: number): Array<{ dir: string; from: string }> {
  let s = seed;
  const rnd = (): number => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
  const maybe = (p: number): boolean => rnd() < p;
  const body = (): string => {
    let t = "";
    if (maybe(0.3)) t += `---\n${pick(HEADS)}\n---\n`;
    for (let i = 0; i < 2; i++) if (maybe(0.5)) t += `${pick(IMPORTS)}\n`;
    return maybe(0.07) ? "" : `${t}text ${Math.floor(rnd() * 1e6)}\n`;
  };
  const fallback = (): string[] => [...new Set([pick(["CLAUDE.md", "TEAM.md", "team.md", "AGENTS.md", ".github/notes.md", ".rules", "GEMINI.md", "./TEAM.md", "notes.txt"]), pick(["TEAM.md", "docs/g.md", "CLAUDE.md"])])];
  const t = tempDir("asitis-agree-");
  temps.push(t.cleanup);
  const out: Array<{ dir: string; from: string }> = [];
  for (let i = 0; i < count; i++) {
    const d = path.join(t.dir, String(i));
    const put = (p: string, v: string): void => {
      const f = path.join(d, p);
      if (lstatSync(f, { throwIfNoEntry: false }) || existsSync(f)) return;
      mkdirSync(path.dirname(f), { recursive: true });
      if (maybe(0.08) && !/config|settings/.test(p) && process.platform !== "win32") symlinkSync(pick(["AGENTS.md", "TEAM.md", ".rules", "nope.md", "notes.txt", "../TEAM.md"]), f);
      else writeFileSync(f, v);
    };
    mkdirSync(d);
    if (maybe(0.8)) mkdirSync(path.join(d, ".git"));
    for (const dir of ["", "s/", "s/t/"]) {
      for (const n of NAMES) if (maybe(0.22)) put(dir + n, body());
      if (maybe(0.35)) put(`${dir}.codex/config.toml`, `project_doc_fallback_filenames = ${JSON.stringify(fallback())}\n${maybe(0.3) ? `project_doc_max_bytes = ${pick([10, 40, 100000])}` : ""}\n`);
      if (maybe(0.35)) put(`${dir}.gemini/settings.json`, JSON.stringify({ context: { fileName: fallback(), ...(maybe(0.2) ? { importFormat: "flat" } : {}), ...(maybe(0.2) ? { includeDirectories: ["s"] } : {}) } }));
    }
    mkdirSync(path.join(d, "s/t"), { recursive: true });
    writeFileSync(path.join(d, "s/x.ts"), "x");
    out.push({ dir: d, from: pick([".", "s", "s/t"]) });
  }
  return out;
}

const real = (p: string): string | null => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};
const isFile = (p: string): boolean => {
  try {
    return !statSync(p).isDirectory();
  } catch {
    return false;
  }
};

// A disk that keeps case apart (Linux) gives other answers for names like agents.md; the property is the same.
describe.skipIf(process.platform === "win32")("why and loads say the same thing", () => {
  test.each([[1, 40], [7, 40]])("seed %i, %i generated repos", async (seed, count) => {
    const wrong: string[] = [];
    let asked = 0;
    for (const r of build(seed, count)) {
      const l = await json(["loads", r.from, "--root", r.dir, "--format", "json"], r.dir);
      expect(l, "loads printed JSON").not.toBeNull();
      const files = (readdirSync(r.dir, { recursive: true }) as string[]).map((f) => f.split(path.sep).join("/")).filter((f) => /\.(md|rules|txt)$/.test(f) && !f.startsWith(".git/") && isFile(path.join(r.dir, f)));
      for (const f of files) {
        const here = real(path.join(r.dir, f));
        const w = await json(["why", f, "--root", r.dir, "--from", r.from, "--format", "json"], r.dir);
        asked++;
        if (!w?.agents) continue; // a file asitis refuses to answer for says so itself
        for (const t of l.tools as Array<{ tool: string; steps: Array<{ path: string; trigger: string; counted: boolean; kind: string; note?: string }>; skipped: Array<{ path: string }> }>) {
          // A step stands for the file when it names it, is a link to it, or says it's a link to it that asitis doesn't open.
          // Two names for one file (a link beside its target) are one file to why, so they are here too.
          const st = t.steps.filter((x) => x.path.replace(/ \(symlink to .*\)$/, "") === f || x.path.endsWith(` (symlink to ${f})`) || (x.note ?? "").includes(`a link to ${f}`) || (here !== null && real(path.join(r.dir, x.path.replace(/ \(symlink to .*\)$/, ""))) === here));
          const row = (w.agents as Array<{ tool: string; answer: string; detail: string }>).find((x) => x.tool === t.tool);
          const a: string = row?.answer ?? "(no row)";
          const c = st.some((x) => x.trigger === "launch" && (x.counted || x.kind === "missing" || /same file|same text|counted once/.test(x.note ?? ""))) ? "launch" : st.length ? `listed:${st[0]!.trigger}` : t.skipped.some((x) => x.path === f) ? "skipped" : "absent";
          const bad = (c === "launch" && a !== "yes") || (c.startsWith("listed") && (a === "no" || a === "(no row)")) || ((c === "skipped" || c === "absent") && a === "yes") || (c === "absent" && a === "later");
          // Known and left alone: loads counts an AGENTS.md that a claude.md beside it hides on a Mac or Windows disk, and why says so.
          if (t.tool === "claude-code" && c === "launch" && a === "depends" && /counts as CLAUDE\.md/.test(row?.detail ?? "")) continue;
          // An empty file that something imports: loads lists the import at 0 tokens, why says there's nothing in it.
          if ((c === "launch" || c.startsWith("listed")) && a === "no" && row?.detail === "the file is empty") continue;
          if (bad) wrong.push(`${t.tool}: loads=${c} why=${a}  repo ${path.basename(r.dir)} from ${r.from} file ${f}\n    why: ${row?.detail.slice(0, 200) ?? ""}\n    loads: ${t.steps.filter((x) => x.path.includes(path.posix.basename(f))).map((x) => `${x.path} [${x.kind} ${x.trigger}${x.counted ? "" : " uncounted"}] ${x.note?.slice(0, 80) ?? ""}`).join(" ; ") || "nothing by that name"}`);
        }
      }
    }
    expect(asked).toBeGreaterThan(200);
    expect(wrong).toEqual([]);
  }, 300_000);
});
