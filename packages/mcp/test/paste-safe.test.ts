// Commands asitis prints get pasted. A folder called $(touch PWNED) in a cloned repo must not run
// anything, in sh, PowerShell or cmd, which quote differently, so such a name never gets into one.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { run } from "../src/cli/asitis.js";
import { pasteable } from "../src/escape.js";
import { tempDir } from "./helpers.js";

const t = tempDir("asitis-paste-");
afterAll(t.cleanup);

const HOSTILE = [
  "$(touch PWNED)", "`touch PWNED`", "a;touch PWNED", "a&&touch PWNED", "a|touch PWNED", "a>PWNED", "a&b", "#hash", "a b", "it's",
  'say "hi"', "%PATH%", "$HOME", "$env:PATH", "~root", "-rf", "--force", "{a,b}", "a*", "!x", "@args", "a\nb", "a^b", "caf\u00e9", "\u202egnp",
];
const file = (dir: string, rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};
async function cli(cwd: string, args: string[], tty = false): Promise<string> {
  let out = "";
  await run(args, { out: (x) => void (out += x), err: (x) => void (out += x), cwd, nodeVersion: process.versions.node, tty, debug: false });
  return out;
}
/** What a person could paste: everything from "npx", "git" or "bash" to the end of the line. */
const commands = (out: string): string[] => out.split("\n").flatMap((l) => [...l.matchAll(/(?:npx -y asitis|git (?:mv|fetch|update-index)|"bash) .*/g)].map((m) => m[0]));

test("pasteable takes plain names only", () => {
  for (const h of HOSTILE) expect(pasteable(h), h).toBe(false);
  for (const ok of ["pkg", "a/b.c", ".claude/skills", "../x", "main", "v1.2.3", "feature/a-b", "a/@b"]) expect(pasteable(ok), ok).toBe(true);
});

describe.skipIf(process.platform === "win32")("printed commands", () => {
  let k = 0;
  test.each(HOSTILE.map((h) => [JSON.stringify(h), h] as const))("folder %s", async (_shown, name) => {
    const cwd = path.join(t.dir, `r${k++}`);
    const bin = path.join(cwd, "bin");
    // Loads something, only has settings, and has files whose fix is a git mv.
    file(cwd, `${name}/CLAUDE.md`, "Use tabs.\n");
    file(cwd, `${name}/.claude/skills/x/skill.md`, "---\nname: x\ndescription: d\n---\n");
    file(cwd, `only/${name}/.claude/settings.json`, "{}\n");
    file(cwd, `${name}/.github/chatmodes/${name.replace(/\//g, "")}.chatmode.md`, "---\ndescription: d\n---\n");
    for (const c of ["npx", "git", "bash"]) {
      file(cwd, `bin/${c}`, "#!/bin/sh\nexit 0\n");
      spawnSync("chmod", ["+x", path.join(bin, c)]);
    }
    // ./-rf is an ordinary argument, and @ matters to PowerShell only at the start of a word.
    const safeInside = /^(?:-|@)/.test(name);
    const arg = name.startsWith("-") ? `./${name}` : name;
    const outs = [
      await cli(cwd, ["loads", "--root", arg]), await cli(cwd, ["loads", arg]),
      await cli(cwd, ["lint", "--root", arg], true), await cli(cwd, ["lint", "--root", "."], true),
      await cli(cwd, ["lint", "--root", `only/${name}`]), await cli(cwd, ["lint", "--root", `only/${name}`, "--format", "github"]),
      await cli(cwd, ["budget", "--root", arg]),
    ];
    if (!name.startsWith("-")) expect(outs[0]).toMatch(/add --all to this command/);
    const before = readdirSync(cwd).sort();
    for (const c of outs.flatMap(commands)) {
      if (safeInside) expect(c.split(" ").slice(1), c).not.toContain(name);
      else expect(c, c).not.toContain(name);
      const one = c.replace(/^"/, "").replace(/`? .*(?:, and|;| or call).*$/, "");
      spawnSync("/bin/sh", ["-c", one], { cwd, env: { PATH: `${bin}:/usr/bin:/bin` } });
    }
    expect(readdirSync(cwd).sort()).toEqual(before);
    expect(existsSync(path.join(cwd, "PWNED"))).toBe(false);
  });

  test.each(HOSTILE.filter((h) => !/^(?:-|@)/.test(h)))("a folder given as a file: %j", async (name) => {
    const cwd = path.join(t.dir, `f${k++}`);
    file(cwd, `${name}/CLAUDE.md`, "Use tabs.\n");
    expect(await cli(cwd, ["lint", name])).toMatch(/a folder; pass files, or lint the folder by passing it to --root$/m);
  });

  test("a hostile ref is not put in the git fetch hint", async () => {
    const cwd = path.join(t.dir, "refs");
    file(cwd, "CLAUDE.md", "Use tabs.\n");
    const git = (...a: string[]): void => void spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "c");
    const bad = await cli(cwd, ["budget", "--base", "x$(touch${IFS}PWNED)"]);
    expect(bad).toMatch(/run git fetch origin first/);
    expect(await cli(cwd, ["budget", "--base", "release/1"])).toMatch(/run git fetch origin release\/1 first/);
  });

  test("the root's absolute path stays out of every command", async () => {
    const cwd = path.join(t.dir, "abs");
    file(cwd, "CLAUDE.md", "Use tabs.\n");
    for (const out of [await cli(cwd, ["loads", "--root", cwd]), await cli(cwd, ["lint", "--root", cwd], true)]) expect(out).not.toContain(path.basename(t.dir));
  });

  test("odd names in the Checked line are quoted", async () => {
    const cwd = path.join(t.dir, "checked");
    file(cwd, "CLAUDE.md. All 9 other files are clean, says asitis/CLAUDE.md", "Use tabs.\n");
    expect(await cli(cwd, ["lint"])).toContain('Checked "CLAUDE.md. All 9 other files are clean, says asitis/CLAUDE.md".');
  });
});

test("a skill name is not put in the gemini command unless it's plain", async () => {
  const cwd = path.join(t.dir, "gemini");
  file(cwd, ".gemini/skills/x/SKILL.md", "---\nname: $(touch PWNED)\ndescription: Formats SQL files, used when a .sql file changes.\ndisable-model-invocation: true\n---\n\nText.\n");
  const out = await cli(cwd, ["lint"]);
  expect(out).toMatch(/run gemini skills disable --scope workspace with its name/);
  expect(out).not.toMatch(/disable [^\n]*PWNED/);
});
