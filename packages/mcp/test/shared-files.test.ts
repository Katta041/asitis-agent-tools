// One big file with thousands of links to it. 0.4.18 before release read and parsed it once per path:
// a 16 MB SKILL.md with 2,001 links took 99 s and 7.6 GB in asitis loads. Now it is parsed once.
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { analyse, docAt } from "../src/doc.js";
import { loadContext } from "../src/load/index.js";
import { Sandbox } from "../src/paths.js";
import { PKG, tempDir } from "./helpers.js";

const CLI = path.join(PKG, "dist/asitis.mjs");
const SERVER = path.join(PKG, "dist/asitis-mcp.mjs");
const PACKAGES = 1500;
const FILE_LINKS = 400;
const t = tempDir("asitis-shared-");
afterAll(t.cleanup);
const root = path.join(t.dir, "proj");

// Enough for one parse on a slow runner, far below one parse per path (8 MB times 1,900 paths).
const LIMIT_MS = 30_000;
const HEAP_MB = 400;

describe.skipIf(process.platform === "win32")("one big file, many paths", () => {
  mkdirSync(path.join(root, "big/s"), { recursive: true });
  mkdirSync(path.join(root, ".claude/rules"), { recursive: true });
  writeFileSync(path.join(root, "CLAUDE.md"), "Use tabs.\n");
  const body = "Some words of text here, and <!-- a comment --> too.\n".repeat(80_000);
  writeFileSync(path.join(root, "big/s/SKILL.md"), `---\nname: s\ndescription: A big one, used when a test asks.\n---\n\n${body}`);
  writeFileSync(path.join(root, "rule.txt.md"), `---\npaths: ["src/**/*.ts", "{a,b}/**"]\n---\n\n${body}`);
  for (let i = 0; i < PACKAGES; i++) {
    mkdirSync(path.join(root, `p${i}/.claude`), { recursive: true });
    symlinkSync("../../big", path.join(root, `p${i}/.claude/skills`), "dir");
  }
  for (let i = 0; i < FILE_LINKS; i++) symlinkSync("../../rule.txt.md", path.join(root, `.claude/rules/r${i}.md`), "file");
  const git = (...a: string[]): void => void spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: root });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "c");

  const cases: Array<[string, string[]]> = [
    ["loads", ["loads", "--format", "json"]],
    ["budget", ["budget", "--format", "json"]],
    ["budget --base", ["budget", "--base", "HEAD", "--format", "json"]],
  ];
  test.each(cases)("%s reads it once", (_name, args) => {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [`--max-old-space-size=${HEAP_MB}`, CLI, ...args], { cwd: root, encoding: "utf8", timeout: LIMIT_MS, maxBuffer: 1 << 28 });
    expect(r.status, r.stderr.slice(0, 400)).toBe(0);
    expect(Date.now() - t0).toBeLessThan(LIMIT_MS);
    expect((JSON.parse(r.stdout) as { schemaVersion: number }).schemaVersion).toBe(1);
  }, LIMIT_MS + 5_000);

  test("MCP context_budget reads it once and gives the whole answer", () => {
    const msg = (o: object): string => `${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`;
    const input = msg({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }) + msg({ method: "notifications/initialized" }) + msg({ id: 2, method: "tools/call", params: { name: "context_budget", arguments: {} } });
    const r = spawnSync(process.execPath, [`--max-old-space-size=${HEAP_MB}`, SERVER, root], { cwd: root, encoding: "utf8", input, timeout: LIMIT_MS, maxBuffer: 1 << 28 });
    const answer = r.stdout.split("\n").find((l) => l.includes('"id":2')) ?? "";
    expect(answer).toMatch(/Claude Code/);
    expect(answer).not.toMatch(/time limit/);
  }, LIMIT_MS + 5_000);

  test("every path shares the text, and none is lost", async () => {
    const ctx = await loadContext(await Sandbox.create([root]));
    const skills = ctx.docs.filter((d) => d.file.rel.endsWith("SKILL.md"));
    expect(skills.length).toBe(PACKAGES + 1);
    expect(new Set(skills.map((d) => d.lines)).size).toBe(1);
    expect(new Set(skills.map((d) => d.path)).size).toBe(PACKAGES + 1);
  });
});

test("a shared parse equals a fresh one at the other path, whatever the kind there", async () => {
  const f = tempDir("asitis-docat-");
  try {
    const text = "\n---\npaths: ['a/**']\nalwaysApply: true\ndescription: d\n---\n\n```\ncode\n```\nText.\n";
    for (const body of [text, text.slice(1), "no frontmatter\n"]) {
      writeFileSync(path.join(f.dir, "one.md"), body);
      const links = [".cursor/rules/x.mdc", ".claude/rules/x.md", ".claude/skills/x/SKILL.md", ".github/instructions/x.instructions.md", ".kiro/steering/x.md", "CLAUDE.md"];
      for (const l of links) {
        mkdirSync(path.dirname(path.join(f.dir, l)), { recursive: true });
        try { symlinkSync(path.join(f.dir, "one.md"), path.join(f.dir, l), "file"); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") return; }
      }
      const sb = await Sandbox.create([f.dir]);
      const show = (x: Parameters<typeof sb.displayFile>[0]): string => sb.displayFile(x);
      const from = await sb.open(links[0]!);
      const first = analyse(from, show(from));
      for (const l of links) {
        const o = await sb.open(l);
        const shared = docAt(first, l, path.join(sb.primary.real, l), show);
        const fresh = analyse(o, show(o));
        expect({ ...shared, file: { ...shared.file, stat: null } }, l).toEqual({ ...fresh, file: { ...fresh.file, stat: null } });
      }
    }
  } finally {
    f.cleanup();
  }
});
