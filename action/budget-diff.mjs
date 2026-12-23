// The budget-diff step of action.yml: on a pull request, runs `asitis budget --base <base>` with
// the bundled CLI, appends the Markdown table to the job summary and, with comment: true, posts
// one pull request comment and edits that same comment on later pushes (found by a hidden marker).
// Inputs arrive as INPUT_* environment variables. The comment is the only network call, it goes to
// the GitHub API with the job's token, and a failed post never fails the job.

import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "asitis.mjs");
export const MARKER = "<!-- asitis-budget-diff -->";
const env = process.env;

/** Workflow command data: %, CR and LF escaped, so the text stays one annotation. */
const data = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const say = (level, msg) => process.stdout.write(`::${level} title=asitis budget-diff::${data(msg)}\n`);

function fail(code, msg) {
  say("error", msg);
  process.exit(code);
}

function bool(name, raw, fallback) {
  const v = (raw ?? "").trim() || fallback;
  if (v !== "true" && v !== "false") fail(2, `${name} must be true or false, not "${v}".`);
  return v === "true";
}

/** root as run.sh takes it: an absolute path inside the workspace becomes relative. */
function rootInput() {
  let root = (env.INPUT_ROOT ?? "").trim() || ".";
  const ws = (env.GITHUB_WORKSPACE ?? "").replace(/[\\/]+$/, "");
  if (ws && path.isAbsolute(root)) {
    if (root === ws) root = ".";
    else if (root.startsWith(`${ws}/`) || root.startsWith(`${ws}\\`)) root = root.slice(ws.length + 1);
  }
  return root;
}

function readEvent() {
  const p = env.GITHUB_EVENT_PATH;
  if (!p) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    fail(2, "could not read the event payload (GITHUB_EVENT_PATH); run this step in a GitHub Actions job.");
  }
}

/** The commit checked out in the workspace, read from .git/HEAD (no git process), or "". */
function checkedOut(ws) {
  const read = (rel) => {
    try {
      return readFileSync(path.join(ws, ".git", rel), "utf8");
    } catch {
      return "";
    }
  };
  const head = read("HEAD").trim();
  if (/^[0-9a-f]{40}$/.test(head)) return head;
  const ref = /^ref: (refs\/[\w./-]+)$/.exec(head)?.[1];
  if (!ref || ref.includes("..")) return "";
  const loose = read(ref).trim();
  if (/^[0-9a-f]{40}$/.test(loose)) return loose;
  return read("packed-refs").split("\n").map((l) => l.split(" ")).find((p) => p[1] === ref)?.[0] ?? "";
}

/**
 * The commit to compare with. With the default pull_request checkout (GITHUB_SHA, the merge commit
 * GitHub made), its first parent is the base branch as GitHub merged it, so the diff is exactly this
 * pull request's change. With the pull request's head checked out instead, the merge base of the
 * base branch and HEAD, so commits that landed on the base branch later do not show up reversed.
 */
function pickBase(pr) {
  const given = (env.INPUT_BUDGET_BASE ?? "").trim();
  if (given) return given;
  const merge = env.GITHUB_SHA ?? "";
  const ws = env.GITHUB_WORKSPACE || process.cwd();
  // Only on pull_request: there GITHUB_SHA is the merge commit. Under pull_request_target it is the
  // base branch tip, and HEAD^1 would compare the base branch with its own previous commit.
  if (env.GITHUB_EVENT_NAME === "pull_request" && pr?.head?.sha && /^[0-9a-f]{40}$/.test(merge) && merge !== pr.head.sha && checkedOut(ws) === merge) return "HEAD^1";
  const baseSha = pr?.base?.sha ?? "";
  return /^[0-9a-f]{40}$/.test(baseSha) ? `${baseSha}...HEAD` : "";
}

function runCli(args) {
  const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status ?? 3, out: r.stdout ?? "", err: (r.stderr ?? "").trim() };
}

async function api(method, url, token, body) {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "asitis-action", ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

/** Posts the comment, or edits the one this step posted before. Returns what it did, for the log and tests. */
export async function upsertComment({ apiUrl, repo, number, token, body, changed, author = "github-actions[bot]" }) {
  const base = `${apiUrl.replace(/\/+$/, "")}/repos/${repo}`;
  let mine = null;
  for (let page = 1; page <= 20; page++) {
    const r = await api("GET", `${base}/issues/${number}/comments?per_page=100&page=${page}`, token);
    if (r.status !== 200 || !Array.isArray(r.json)) return { action: "failed", status: r.status };
    for (const c of r.json) {
      if (typeof c?.body !== "string" || !c.body.startsWith(MARKER)) continue;
      // Only the comment-author's own comment (by default the Actions bot, which must be a Bot
      // account): a comment by anyone else that starts with the marker is never edited.
      // Logins are not case-sensitive on GitHub.
      if (String(c.user?.login ?? "").toLowerCase() !== author.toLowerCase()) continue;
      if (author.toLowerCase() === "github-actions[bot]" && c.user?.type !== "Bot") continue;
      mine = c;
    }
    if (r.json.length < 100) break;
  }
  if (mine) {
    if (mine.body === body) return { action: "unchanged", id: mine.id };
    const r = await api("PATCH", `${base}/issues/comments/${mine.id}`, token, { body });
    if (r.status === 200) return { action: "updated", id: mine.id };
    return { action: "failed", status: r.status };
  }
  // No comment yet and nothing changed: say nothing, so pull requests that do not touch steering
  // files get no comment at all.
  if (!changed) return { action: "skipped" };
  const r = await api("POST", `${base}/issues/${number}/comments`, token, { body });
  return r.status === 201 ? { action: "created", id: r.json?.id } : { action: "failed", status: r.status };
}

async function main() {
  // The token stays in this process: the CLI runs without it.
  const token = env.INPUT_GITHUB_TOKEN ?? "";
  delete process.env.INPUT_GITHUB_TOKEN;
  const root = rootInput();
  const comment = bool("comment", env.INPUT_COMMENT, "false");
  const author = (env.INPUT_COMMENT_AUTHOR ?? "").trim() || "github-actions[bot]";
  const event = readEvent();
  const pr = event?.pull_request ?? null;
  const base = pickBase(pr);
  if (!base) {
    say("notice", `budget-diff runs on pull_request events (this is ${env.GITHUB_EVENT_NAME || "not a pull request"}); set budget-base to compare with a commit on other events. Skipped.`);
    return;
  }

  // Any other event with a pull request in its payload (pull_request_target above all) may have the
  // base branch checked out, and comparing that would say "no change" whatever the pull request
  // does. The CLI looks for the pull request's head commit in HEAD's history, and skips without it.
  const headSha = pr?.head?.sha ?? "";
  const only = env.GITHUB_EVENT_NAME !== "pull_request" && /^[0-9a-f]{40}$/.test(headSha) ? ["--if-contains", headSha] : [];
  const json = runCli(["budget", "--root", root, "--base", base, ...only, "--format", "json"]);
  if (json.code !== 0) fail(json.code === 3 ? 3 : 2, json.err.split("\n")[0]?.replace(/^asitis: /, "") || `asitis budget exited with code ${json.code}.`);
  let changed = true;
  let compared = true;
  try {
    const r = JSON.parse(json.out);
    changed = r.changed !== false;
    compared = r.compared !== false;
  } catch {
    // keep true: show the table rather than hide it
  }
  if (!compared) {
    // No summary, no comment and no budget-changed: nothing was compared, so there is nothing to say
    // about this pull request, and a comment from an earlier run stays as it was.
    say("notice", `the pull request's files are not checked out, so there is nothing to compare: its head commit ${headSha.slice(0, 7)} is not in the checked-out history (${env.GITHUB_EVENT_NAME || "this event"} may check out the base branch by default). Run budget-diff on pull_request, or see "Token change on pull requests" in action/README.md. Skipped.`);
    return;
  }
  const md = runCli(["budget", "--root", root, "--base", base, "--format", "md"]);
  if (md.code !== 0) fail(md.code === 3 ? 3 : 2, md.err.split("\n")[0]?.replace(/^asitis: /, "") || `asitis budget exited with code ${md.code}.`);
  const body = `${MARKER}\n${md.out}`;
  process.stdout.write(md.out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${md.out}\n`);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `budget-changed=${changed}\n`);

  if (!comment) return;
  const number = pr?.number;
  const repo = env.GITHUB_REPOSITORY ?? "";
  if (!number || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    say("warning", "comment: true only works on pull_request events; the table is in the job summary.");
    return;
  }
  if (!token) {
    say("warning", "comment: true needs a token; leave github-token at its default. The table is in the job summary.");
    return;
  }
  let r;
  try {
    r = await upsertComment({ apiUrl: env.GITHUB_API_URL || "https://api.github.com", repo, number, token, body, changed, author });
  } catch {
    r = { action: "failed", status: 0 };
  }
  if (r.action === "failed") {
    const why = r.status === 403 || r.status === 404 ? "the token cannot write to this pull request (give the job permissions: pull-requests: write; pull requests from forks get a read-only token)" : `the GitHub API answered ${r.status || "nothing"}`;
    say("warning", `could not post the budget comment: ${why}. The table is in the job summary.`);
  } else process.stdout.write(`asitis: pull request comment ${r.action}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
