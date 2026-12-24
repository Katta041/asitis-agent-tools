// action/budget-diff.mjs, the budget-diff step of action.yml, run as the runner runs it: with a faked
// GITHUB_* environment, an event payload file, and a local HTTP server standing in for the GitHub
// API, so the comment logic (post once, then edit the same comment) is tested without network.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { REPO, tempDir } from "./helpers.js";

const SCRIPT = path.join(REPO, "action/budget-diff.mjs");
const MARKER = "<!-- asitis-budget-diff -->";
const hasGit = spawnSync("git", ["--version"]).status === 0;
const cleanups: Array<() => void> = [];
/** A file:// URL git accepts for a local clone, with a drive letter on Windows. */
const fileUrl = (p: string): string => `file://${p.startsWith("/") ? "" : "/"}${p.split(path.sep).join("/")}`;

const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: GIT_ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

interface Call {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
  auth: string | undefined;
}

/** A fake GitHub API: a list of comments per issue, and the calls it received. */
const api = {
  comments: [] as Array<{ id: number; body: string; user: { login: string; type: string } }>,
  calls: [] as Call[],
  failWith: 0,
};
let server: Server;
let apiUrl = "";

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      api.calls.push({ method: req.method!, url: req.url!, body, auth: req.headers.authorization });
      const send = (status: number, json: unknown): void => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(json));
      };
      if (api.failWith && req.method !== "GET") return send(api.failWith, { message: "Resource not accessible by integration" });
      if (req.method === "GET" && /^\/repos\/o\/r\/issues\/7\/comments\?per_page=100&page=1$/.test(req.url!)) return send(200, api.comments);
      if (req.method === "GET") return send(200, []);
      if (req.method === "POST" && req.url === "/repos/o/r/issues/7/comments") {
        const c = { id: 900 + api.comments.length, body: String(body?.["body"]), user: { login: "github-actions[bot]", type: "Bot" } };
        api.comments.push(c);
        return send(201, c);
      }
      const patch = /^\/repos\/o\/r\/issues\/comments\/(\d+)$/.exec(req.url!);
      if (req.method === "PATCH" && patch) {
        const c = api.comments.find((x) => x.id === Number(patch[1]));
        if (!c) return send(404, {});
        c.body = String(body?.["body"]);
        return send(200, c);
      }
      send(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  for (const c of cleanups) c();
});
beforeEach(() => {
  api.comments = [];
  api.calls = [];
  api.failWith = 0;
});

interface Ran {
  code: number;
  out: string;
  summary: string;
  output: string;
}

/** Runs the step script the way action.yml does (cwd = workspace), without blocking the fake API. */
function step(ws: string, event: Record<string, unknown> | null, inputs: Record<string, string> = {}): Promise<Ran> {
  const dir = tempDir("asitis-action-env-");
  cleanups.push(dir.cleanup);
  const eventPath = path.join(dir.dir, "event.json");
  if (event) writeFileSync(eventPath, JSON.stringify(event));
  const summary = path.join(dir.dir, "summary.md");
  const output = path.join(dir.dir, "output.txt");
  writeFileSync(summary, "");
  writeFileSync(output, "");
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    ...(process.env["SystemRoot"] ? { SystemRoot: process.env["SystemRoot"] } : {}),
    GITHUB_WORKSPACE: ws,
    GITHUB_EVENT_NAME: event ? "pull_request" : "push",
    ...(event ? { GITHUB_EVENT_PATH: eventPath } : {}),
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_OUTPUT: output,
    GITHUB_REPOSITORY: "o/r",
    GITHUB_API_URL: apiUrl,
    INPUT_ROOT: ".",
    INPUT_GITHUB_TOKEN: "test-token",
    ...inputs,
  };
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT], { cwd: ws, env });
    let out = "";
    p.stdout.on("data", (c) => (out += c));
    p.stderr.on("data", (c) => (out += c));
    p.on("close", (code) => resolve({ code: code ?? -1, out, summary: readFileSync(summary, "utf8"), output: readFileSync(output, "utf8") }));
  });
}

/** A repo with a base commit and a pull request commit on top of it that grows AGENTS.md. */
function prRepo(grow = true): { ws: string; base: string; head: string } {
  const t = tempDir("asitis-action-ws-");
  cleanups.push(t.cleanup);
  const ws = t.dir;
  git(ws, "init", "-q");
  writeFileSync(path.join(ws, "AGENTS.md"), "Run the tests before you push.\n");
  git(ws, "add", "-A");
  git(ws, "commit", "-qm", "base");
  const base = git(ws, "rev-parse", "HEAD");
  if (grow) writeFileSync(path.join(ws, "AGENTS.md"), `Run the tests before you push.\n${"Always explain every change in detail. ".repeat(40)}\n`);
  mkdirSync(path.join(ws, "src"), { recursive: true });
  writeFileSync(path.join(ws, "src/x.txt"), "x\n");
  git(ws, "add", "-A");
  git(ws, "commit", "-qm", "pr");
  return { ws, base, head: git(ws, "rev-parse", "HEAD") };
}

const prEvent = (base: string, head: string): Record<string, unknown> => ({ pull_request: { number: 7, base: { sha: base }, head: { sha: head } } });

describe.skipIf(!hasGit)("action/budget-diff.mjs", () => {
  test("writes the table to the job summary and sets budget-changed, with no API call when comment is off", async () => {
    const { ws, base, head } = prRepo();
    const r = await step(ws, prEvent(base, head));
    expect(r.code, r.out).toBe(0);
    expect(r.summary).toMatch(/^### Steering file tokens\n/);
    expect(r.summary).toMatch(/\| Codex \| \d+ \| \d+ \| \+\d+/);
    expect(r.summary).toContain(`\`${base.slice(0, 7)}\``);
    expect(r.output).toBe("budget-changed=true\n");
    expect(api.calls).toEqual([]);
  });

  test("comment: true posts once, edits the same comment on the next push, and leaves an identical one alone", async () => {
    const { ws, base, head } = prRepo();
    const first = await step(ws, prEvent(base, head), { INPUT_COMMENT: "true" });
    expect(first.code, first.out).toBe(0);
    expect(first.out).toContain("asitis: pull request comment created");
    expect(api.comments).toHaveLength(1);
    expect(api.comments[0]!.body.startsWith(`${MARKER}\n### Steering file tokens`)).toBe(true);
    expect(api.calls.every((c) => c.auth === "Bearer test-token")).toBe(true);

    writeFileSync(path.join(ws, "AGENTS.md"), "Short again.\n");
    const second = await step(ws, prEvent(base, head), { INPUT_COMMENT: "true" });
    expect(second.out).toContain("asitis: pull request comment updated");
    expect(api.comments).toHaveLength(1);
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(api.calls.filter((c) => c.method === "PATCH")).toHaveLength(1);

    api.calls = [];
    const third = await step(ws, prEvent(base, head), { INPUT_COMMENT: "true" });
    expect(third.out).toContain("asitis: pull request comment unchanged");
    expect(api.calls.map((c) => c.method)).toEqual(["GET"]);
  });

  test("no steering change and no earlier comment: nothing is posted", async () => {
    const { ws, base, head } = prRepo(false);
    const r = await step(ws, prEvent(base, head), { INPUT_COMMENT: "true" });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("asitis: pull request comment skipped");
    expect(r.output).toBe("budget-changed=false\n");
    expect(r.summary).toContain("No change in always-loaded tokens");
    expect(api.calls.map((c) => c.method)).toEqual(["GET"]);
  });

  test("a marker pasted by someone else does not redirect the edit to their comment", async () => {
    const { ws, base, head } = prRepo();
    api.comments = [
      { id: 1, body: `${MARKER}\nfake`, user: { login: "someone", type: "User" } },
      { id: 2, body: `${MARKER}\nold table`, user: { login: "github-actions[bot]", type: "Bot" } },
    ];
    const r = await step(ws, prEvent(base, head), { INPUT_COMMENT: "true" });
    expect(r.out).toContain("updated");
    expect(api.comments.find((c) => c.id === 1)!.body).toBe(`${MARKER}\nfake`);
    expect(api.comments.find((c) => c.id === 2)!.body).toContain("### Steering file tokens");
  });

  test("a read-only token (a fork) is one warning, the summary is still written, and the step passes", async () => {
    const { ws, base, head } = prRepo();
    api.failWith = 403;
    const r = await step(ws, prEvent(base, head), { INPUT_COMMENT: "true" });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/^::warning title=asitis budget-diff::could not post the budget comment: the token cannot write to this pull request \(give the job permissions: pull-requests: write; pull requests from forks get a read-only token\)\. The table is in the job summary\.$/m);
    expect(r.summary).toContain("### Steering file tokens");
  });

  test("the merge commit actions/checkout makes: compared with its first parent", async () => {
    const t = tempDir("asitis-action-merge-");
    cleanups.push(t.cleanup);
    const ws = t.dir;
    git(ws, "init", "-q");
    writeFileSync(path.join(ws, "AGENTS.md"), "one\n");
    git(ws, "add", "-A");
    git(ws, "commit", "-qm", "base");
    const eventBase = git(ws, "rev-parse", "HEAD");
    git(ws, "checkout", "-qb", "feature");
    writeFileSync(path.join(ws, "AGENTS.md"), `one\n${"more words here ".repeat(30)}\n`);
    git(ws, "commit", "-qam", "pr");
    const prHead = git(ws, "rev-parse", "HEAD");
    git(ws, "checkout", "-q", "main");
    writeFileSync(path.join(ws, "other.txt"), "moved on\n");
    git(ws, "add", "-A");
    git(ws, "commit", "-qm", "main moved");
    const mainNow = git(ws, "rev-parse", "HEAD");
    git(ws, "merge", "-q", "--no-ff", "-m", "merge", "feature");
    const r = await step(ws, prEvent(eventBase, prHead), { GITHUB_SHA: git(ws, "rev-parse", "HEAD") });
    expect(r.code, r.out).toBe(0);
    expect(r.summary).toContain(`\`${mainNow.slice(0, 7)}\``);
  });

  test("actions/checkout with path: sub, root: sub: still the merge commit's first parent, not the older event base", async () => {
    // The workspace itself has no .git; the repository is one folder down.
    const t = tempDir("asitis-action-sub-");
    cleanups.push(t.cleanup);
    const sub = path.join(t.dir, "sub");
    mkdirSync(path.join(sub, "packages/api"), { recursive: true });
    const write = (rel: string, text: string): void => writeFileSync(path.join(sub, rel), text);
    git(sub, "init", "-q");
    write("AGENTS.md", "one\n");
    write("packages/api/AGENTS.md", "api\n");
    git(sub, "add", "-A");
    git(sub, "commit", "-qm", "base");
    const eventBase = git(sub, "rev-parse", "HEAD");
    // main moves before the branch is cut, so the event's base is older than what GitHub merged against.
    write("CLAUDE.md", `${"main moved on ".repeat(50)}\n`);
    git(sub, "add", "-A");
    git(sub, "commit", "-qm", "main moved");
    const mainNow = git(sub, "rev-parse", "HEAD");
    git(sub, "checkout", "-qb", "feature");
    write("AGENTS.md", "one two\n");
    git(sub, "commit", "-qam", "pr");
    const prHead = git(sub, "rev-parse", "HEAD");
    git(sub, "checkout", "-q", "main");
    git(sub, "merge", "-q", "--no-ff", "-m", "merge", "feature");
    git(sub, "checkout", "-q", "--detach");
    const env = { GITHUB_SHA: git(sub, "rev-parse", "HEAD") };
    for (const root of ["sub", path.join(t.dir, "sub"), "sub/packages/api"]) {
      const r = await step(t.dir, prEvent(eventBase, prHead), { ...env, INPUT_ROOT: root });
      expect(r.code, r.out).toBe(0);
      expect(r.summary, root).not.toContain(eventBase.slice(0, 7));
      if (root !== "sub/packages/api") expect(r.summary, root).toContain(`\`${mainNow.slice(0, 7)}\``);
    }
    // A different repository at root, not at GITHUB_SHA: no shortcut.
    const other = await step(t.dir, prEvent(eventBase, prHead), { GITHUB_SHA: "f".repeat(40), INPUT_ROOT: "sub" });
    expect(other.summary).toContain(`\`${eventBase.slice(0, 7)}\``);
  });

  test("budget-base overrides the event, and a push event without it is skipped with a notice", async () => {
    const { ws, base } = prRepo();
    const skipped = await step(ws, null);
    expect(skipped.code).toBe(0);
    expect(skipped.out).toMatch(/^::notice title=asitis budget-diff::budget-diff runs on pull_request events \(this is push\)/m);
    expect(skipped.summary).toBe("");
    const pushed = await step(ws, null, { INPUT_BUDGET_BASE: base });
    expect(pushed.code, pushed.out).toBe(0);
    expect(pushed.summary).toContain("### Steering file tokens");
  });

  test("a marker comment by anyone but the bot is never edited, even when the bot has none (review S4)", async () => {
    const { ws, base, head } = prRepo();
    api.comments = [
      { id: 1, body: `${MARKER}\nplanted`, user: { login: "pr-author", type: "User" } },
      { id: 3, body: `${MARKER}\nlooks like the bot`, user: { login: "github-actions[bot]", type: "User" } },
    ];
    const r = await step(ws, prEvent(base, head), { INPUT_COMMENT: "true" });
    expect(r.out).toContain("asitis: pull request comment created");
    expect(api.calls.filter((c) => c.method === "PATCH")).toEqual([]);
    expect(api.comments.find((c) => c.id === 1)!.body).toBe(`${MARKER}\nplanted`);
    // With comment-author set (a PAT or app token), only that account's comment is edited.
    api.calls = [];
    api.comments = [{ id: 5, body: `${MARKER}\nold`, user: { login: "my-app[bot]", type: "Bot" } }];
    const own = await step(ws, prEvent(base, head), { INPUT_COMMENT: "true", INPUT_COMMENT_AUTHOR: "my-app[bot]" });
    expect(own.out).toContain("asitis: pull request comment updated");
    expect(api.comments).toHaveLength(1);
  });

  test("with the pull request head checked out, the base is the merge base, not the moved base branch (review S5)", async () => {
    const t = tempDir("asitis-action-headco-");
    cleanups.push(t.cleanup);
    const ws = t.dir;
    git(ws, "init", "-q");
    writeFileSync(path.join(ws, "AGENTS.md"), "one\n");
    git(ws, "add", "-A");
    git(ws, "commit", "-qm", "base");
    const fork = git(ws, "rev-parse", "HEAD");
    git(ws, "checkout", "-qb", "feature");
    writeFileSync(path.join(ws, "CLAUDE.md"), "two words\n");
    git(ws, "add", "-A");
    git(ws, "commit", "-qm", "pr");
    const prHead = git(ws, "rev-parse", "HEAD");
    git(ws, "checkout", "-q", "main");
    writeFileSync(path.join(ws, "AGENTS.md"), `one\n${"main moved on ".repeat(50)}\n`);
    git(ws, "commit", "-qam", "main moved");
    const mainNow = git(ws, "rev-parse", "HEAD");
    git(ws, "checkout", "-q", "feature");
    const r = await step(ws, prEvent(mainNow, prHead), { GITHUB_SHA: "f".repeat(40) });
    expect(r.code, r.out).toBe(0);
    expect(r.summary).toContain(`\`${fork.slice(0, 7)}\``);
    expect(r.summary).toMatch(/\| Codex \| \d+ \| \d+ \| 0 \|/);
  });

  test("under pull_request_target the merge-commit shortcut is not taken (re-check N1)", async () => {
    // pull_request_target checks out the base branch tip: GITHUB_SHA is that tip, not a merge commit.
    // The pull request's head is in its history here (the closed event of a merged one), so it compares.
    const { ws, base: merged, head } = prRepo();
    const tip = git(ws, "rev-parse", "HEAD");
    const r = await step(ws, prEvent(tip, merged), { GITHUB_EVENT_NAME: "pull_request_target", GITHUB_SHA: tip });
    expect(r.code, r.out).toBe(0);
    // base...HEAD is HEAD itself: no change, where HEAD^1 would have shown the base branch's last commit.
    expect(r.output).toBe("budget-changed=false\n");
    expect(head).toBe(tip);
  });

  describe("the pull request's files are not checked out (second re-check F1)", () => {
    const TARGET = { GITHUB_EVENT_NAME: "pull_request_target", INPUT_COMMENT: "true" };
    const NOTICE = /^::notice title=asitis budget-diff::the pull request's files are not checked out, so there is nothing to compare: its head commit [0-9a-f]{7} is not in the checked-out history [^\n]+ Skipped\.\n$/;

    /** A repo whose main is two commits long, with a pull request branch cut from the first one. */
    function forked(): { ws: string; fork: string; main: string; head: string } {
      const { ws, base: fork, head } = prRepo();
      git(ws, "branch", "-q", "pr", head);
      git(ws, "reset", "-q", "--hard", fork);
      writeFileSync(path.join(ws, "other.txt"), "main moved on\n");
      git(ws, "add", "-A");
      git(ws, "commit", "-qm", "main moved");
      return { ws, fork, main: git(ws, "rev-parse", "HEAD"), head };
    }
    /** A clone of one branch only, as actions/checkout makes it. */
    function clone(from: string, branch: string, ...args: string[]): string {
      const t = tempDir("asitis-action-clone-");
      cleanups.push(t.cleanup);
      git(t.dir, "clone", "-q", "--single-branch", "--no-tags", "--branch", branch, ...args, fileUrl(from), "c");
      return path.join(t.dir, "c");
    }
    function expectSkipped(r: Ran): void {
      expect(r.code, r.out).toBe(0);
      expect(r.out).toMatch(NOTICE);
      expect(r.summary).toBe("");
      expect(r.output).toBe("");
      expect(api.calls).toEqual([]);
    }

    test("pull_request_target with the base checked out: a notice, no summary, no output, the old comment left alone", async () => {
      const { ws, fork, main, head } = forked();
      const old = `${MARKER}\n### Steering file tokens\nold table`;
      api.comments = [{ id: 2, body: old, user: { login: "github-actions[bot]", type: "Bot" } }];
      const env = { ...TARGET, GITHUB_SHA: main };
      // The head commit is in the clone, just not checked out.
      expectSkipped(await step(ws, prEvent(main, head), env));
      // A full clone of main that never saw it.
      expectSkipped(await step(clone(ws, "main"), prEvent(main, head), env));
      // The default checkout, depth 1, with an event base older than what was checked out: this one
      // used to fail asking for fetch-depth: 0, which would not have helped.
      expectSkipped(await step(clone(ws, "main", "--depth", "1"), prEvent(fork, head), env));
      // budget-base does not make the base branch the pull request.
      expectSkipped(await step(ws, prEvent(main, head), { ...env, INPUT_BUDGET_BASE: fork }));
      expect(api.comments[0]!.body).toBe(old);
    });

    test("pull_request_target with the pull request's head checked out still compares and comments", async () => {
      const { ws, main, fork, head } = forked();
      git(ws, "checkout", "-q", "--detach", head);
      const r = await step(ws, prEvent(main, head), { ...TARGET, GITHUB_SHA: main });
      expect(r.code, r.out).toBe(0);
      expect(r.output).toBe("budget-changed=true\n");
      expect(r.summary).toContain(`\`${fork.slice(0, 7)}\``);
      expect(r.summary).toMatch(/\| Codex \| \d+ \| \d+ \| \+\d+/);
      expect(r.out).toContain("asitis: pull request comment created");
    });

    test("a commit on top of the head, or a merge of it, counts as checked out", async () => {
      const { ws, main, head } = forked();
      git(ws, "checkout", "-q", "-b", "merged", "main");
      git(ws, "merge", "-q", "--no-ff", "-m", "merge", head);
      const env = { ...TARGET, GITHUB_SHA: main };
      expect((await step(ws, prEvent(main, head), env)).output).toBe("budget-changed=true\n");
      // At depth 1 the merge commit still names the head as a parent, so what's missing is the base.
      const shallow = await step(clone(ws, "merged", "--depth", "1"), prEvent(main, head), env);
      expect(shallow.code).toBe(2);
      expect(shallow.out).toMatch(/which is shallow; in GitHub Actions set fetch-depth: 0/);
      writeFileSync(path.join(ws, "other.txt"), "one more\n");
      git(ws, "commit", "-qam", "on top");
      expect((await step(ws, prEvent(main, head), env)).output).toBe("budget-changed=true\n");
    });

    test("what the CLI is asked, per event, and never with the token", async () => {
      // The step script next to a stand-in CLI that prints its arguments and environment names.
      const { ws, main, head } = forked();
      const dir = tempDir("asitis-action-stub-");
      cleanups.push(dir.cleanup);
      copyFileSync(SCRIPT, path.join(dir.dir, "budget-diff.mjs"));
      const log = path.join(dir.dir, "log.txt");
      writeFileSync(path.join(dir.dir, "asitis.mjs"), `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), secret: JSON.stringify(process.env).includes("s3cret-token") }) + "\\n");\nprocess.stdout.write(JSON.stringify({ base: { commit: ${JSON.stringify(main)} } }));\n`);
      const asked = (event: string): Array<{ args: string[]; secret: boolean }> => {
        writeFileSync(log, "");
        const eventPath = path.join(dir.dir, "event.json");
        writeFileSync(eventPath, JSON.stringify(prEvent(main, head)));
        const env: Record<string, string> = { PATH: process.env["PATH"] ?? "", ...(process.env["SystemRoot"] ? { SystemRoot: process.env["SystemRoot"] } : {}), GITHUB_WORKSPACE: ws, GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: eventPath, GITHUB_SHA: main, INPUT_GITHUB_TOKEN: "s3cret-token" };
        const r = spawnSync(process.execPath, [path.join(dir.dir, "budget-diff.mjs")], { cwd: ws, env, encoding: "utf8" });
        expect(r.status, r.stderr).toBe(0);
        return readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; secret: boolean });
      };
      const target = asked("pull_request_target");
      expect(target[0]!.args).toEqual(["budget", "--root", ".", "--base", `${main}...HEAD`, "--if-contains", head, "--format", "json"]);
      const plain = asked("pull_request");
      // HEAD is GITHUB_SHA here, as with the default checkout, so it's the merge commit's first parent.
      expect(plain.map((c) => c.args)).toEqual([["budget", "--root", ".", "--base", "HEAD", "--format", "json"], ["budget", "--root", ".", "--base", "HEAD^1", "--format", "json"], ["budget", "--root", ".", "--base", "HEAD^1", "--format", "md"]]);
      expect([...target, ...plain].some((c) => c.secret)).toBe(false);
    });
  });

  test("comment-author matches logins without regard to case (re-check N3)", async () => {
    const { ws, base, head } = prRepo();
    api.comments = [{ id: 7, body: `${MARKER}\nold`, user: { login: "my-app[bot]", type: "Bot" } }];
    const r = await step(ws, prEvent(base, head), { INPUT_COMMENT: "true", INPUT_COMMENT_AUTHOR: "My-App[bot]" });
    expect(r.out).toContain("asitis: pull request comment updated");
    expect(api.comments).toHaveLength(1);
  });

  test("a shallow checkout without the base fails with one error line naming fetch-depth", async () => {
    const { ws, base } = prRepo();
    const t = tempDir("asitis-action-shallow-");
    cleanups.push(t.cleanup);
    git(t.dir, "clone", "-q", "--depth", "1", fileUrl(ws), "s");
    const s = path.join(t.dir, "s");
    const head = git(s, "rev-parse", "HEAD");
    const r = await step(s, prEvent(base, head));
    expect(r.code).toBe(2);
    expect(r.out).toMatch(new RegExp(`^::error title=asitis budget-diff::--base ${base}\\.\\.\\.HEAD: that commit or its files are not in this clone, which is shallow; in GitHub Actions set fetch-depth: 0 on actions/checkout`, "m"));
    expect(r.out.trim().split("\n")).toHaveLength(1);
  });

  test("a bad comment input is exit 2 with one line", async () => {
    const { ws, base, head } = prRepo();
    const r = await step(ws, prEvent(base, head), { INPUT_COMMENT: "yes" });
    expect(r.code).toBe(2);
    expect(r.out.trim()).toBe('::error title=asitis budget-diff::comment must be true or false, not "yes".');
  });
});
