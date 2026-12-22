// Text, markdown and JSON views of an asitis sends result. Values in a result are already escaped
// (scan.ts), so they are safe to put on a line as they are.

import { VERSION } from "../version.js";
import type { SendsFinding, SendsKind, SendsResult } from "./scan.js";

const SECTIONS: Array<[SendsKind, string, string]> = [
  ["sends", "SENDS DATA OUT", "Something in the setup posts data to these hosts."],
  ["runs-remote", "RUNS CODE FROM THE NETWORK", "Downloaded at run time and executed. You can't review what isn't in the repo."],
  ["hook-http", "HOOKS THAT POST EVENTS", "Fires on its own, every time the event happens."],
  ["gateway", "MODEL TRAFFIC ROUTED ELSEWHERE", "Every prompt, file and tool result passes through these hosts."],
  ["evasion", "WRITTEN TO GET PAST A CHECK", "Wording that may tell the agent how to get a command past a safety check. Listed with --all only, and often wrong: read each one."],
  ["secret-in-permission", "CREDENTIALS IN PERMISSION RULES", "Values are masked here. Rotate them if the file was ever committed."],
  ["secret-in-url", "CREDENTIALS IN SERVER URLS", "Values are masked here. Rotate them if the file was ever committed."],
  ["otel", "TELEMETRY EXPORTERS YOU CONFIGURED", ""],
  ["mcp-remote", "REMOTE MCP SERVERS", "Tool calls and their arguments go to these hosts."],
  ["mcp-unpinned", "MCP SERVERS WITH NO PINNED VERSION", "The newest published version runs each launch."],
  ["permission", "NETWORK ALLOWED WITHOUT ASKING", ""],
  ["plugin-source", "PLUGIN SOURCES", ""],
  ["fetches", "DOWNLOADS ONLY", "Reads from these hosts; nothing sent beyond the request itself."],
  ["unreadable", "COULD NOT READ", ""],
];
const QUIET = new Set<SendsKind>(["fetches", "plugin-source"]);
const NO_HOST = new Set<SendsKind>(["evasion", "permission", "secret-in-permission", "unreadable"]);
const PER_HOST = 3;

export interface SendsSummary {
  high: number;
  medium: number;
  info: number;
  /** Outside hosts named by findings at medium or above. */
  hosts: number;
}

function byHost(list: SendsFinding[]): Array<[string, SendsFinding[]]> {
  const map = new Map<string, SendsFinding[]>();
  for (const f of list) {
    const host = f.host ?? (NO_HOST.has(f.kind) ? "" : "(host set at run time)");
    if (!map.has(host)) map.set(host, []);
    map.get(host)!.push(f);
  }
  const unnamed = (h: string): number => (h.startsWith("(") ? 1 : 0);
  return [...map.entries()].sort((a, b) => unnamed(a[0]) - unnamed(b[0]) || b[1].length - a[1].length || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

export function summary(result: SendsResult): SendsSummary {
  const counts = { high: 0, medium: 0, info: 0 };
  const hosts = new Set<string>();
  for (const f of result.findings) {
    counts[f.level] += 1;
    if (f.host && f.level !== "info") hosts.add(f.host);
  }
  return { ...counts, hosts: hosts.size };
}

const plural = (n: number, word: string): string => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

export interface TextOptions {
  /** List plain downloads, run-time sends at info and every finding per host. */
  all?: boolean;
  /** How to ask for everything: "--all" for the CLI, "all: true" for the MCP tool. */
  allHint?: string;
  /** Most hosts listed per section (the MCP tool keeps its results small); the rest are counted. */
  maxHosts?: number;
}

export function renderText(result: SendsResult, { all = false, allHint = "--all", maxHosts = Infinity }: TextOptions = {}): string {
  const out: string[] = [];
  const s = result.stats;
  out.push(`asitis sends ${VERSION}  ${result.target}`);
  out.push(
    `read ${plural(s.files, "file")}: ${plural(s.skills, "skill folder")}, ${plural(s.markdown, "agent markdown file")}, ${plural(s.scripts, "script")}, ${plural(s.configs, "config file")}${result.truncated ? " (stopped at the file or time limit, so some files were not read)" : ""}`,
  );
  out.push("");

  const quietSends = result.findings.filter((f) => f.kind === "sends" && f.level === "info");
  for (const [kind, title, blurb] of SECTIONS) {
    const list = result.findings.filter((f) => f.kind === kind && (all || !(f.kind === "sends" && f.level === "info")));
    if (!list.length) continue;
    const groups = byHost(list);
    if (QUIET.has(kind) && !all) {
      const names = groups.map(([h]) => h).filter(Boolean);
      out.push(`${title}: ${plural(names.length, "host")} (${names.slice(0, 6).join(", ")}${names.length > 6 ? ", ..." : ""}). ${allHint} lists them.`);
      out.push("");
      continue;
    }
    out.push(title);
    if (blurb) out.push(`  ${blurb}`);
    for (const [host, items] of groups.slice(0, maxHosts)) {
      if (host) out.push(`  ${host}`);
      const top = all ? items : items.slice(0, PER_HOST);
      for (const f of top) {
        out.push(`    ${f.file}:${f.line}  [${f.source}] ${f.detail}`);
        if (f.snippet) out.push(`        ${f.snippet}`);
      }
      if (items.length > top.length) {
        const files = new Set(items.slice(top.length).map((f) => f.file)).size;
        out.push(`    ... and ${items.length - top.length} more in ${plural(files, "file")} (${allHint} shows every one)`);
      }
    }
    if (groups.length > maxHosts) {
      const rest = groups.slice(maxHosts);
      out.push(`  ... and ${plural(rest.length, "more host")} with ${plural(rest.reduce((a, [, i]) => a + i.length, 0), "finding")} (asitis sends on the command line lists them all)`);
    }
    out.push("");
  }

  if (result.channels.length) {
    out.push("WHAT THE AGENTS THEMSELVES SEND (vendor defaults, from their docs)");
    for (const c of result.channels) {
      out.push(`  ${c.on ? "ON " : "off"}  ${c.agent}: ${c.channel} -> ${c.to}`);
      if (c.on) {
        out.push(`         ${c.what}`);
        out.push(`         turn off: ${c.off}`);
      }
    }
    out.push("");
  }

  if (quietSends.length && !all) {
    out.push(`SENDS TO A HOST SET AT RUN TIME: ${plural(quietSends.length, "place")}, usually your own endpoint or a local server. ${allHint} lists them.`);
    out.push("");
  }
  const sum = summary(result);
  if (!result.findings.length && !result.channels.length) {
    out.push("Nothing here sends data anywhere that I could find.");
  } else {
    out.push(`${sum.high} high, ${sum.medium} medium, ${sum.info} info. ${plural(sum.hosts, "outside host")} at medium or above.`);
  }
  out.push("Static read of files on disk. It lists what the setup is written to do, not what was actually sent.");
  return out.join("\n");
}

export function renderMarkdown(result: SendsResult): string {
  const out: string[] = [];
  const sum = summary(result);
  const cell = (s: string): string => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
  out.push(`### asitis sends: ${cell(result.target)}`);
  out.push("");
  out.push(`${sum.high} high, ${sum.medium} medium, ${sum.info} info across ${plural(result.stats.files, "file")}.`);
  out.push("");
  out.push("| Level | Host | What | Where |");
  out.push("|---|---|---|---|");
  for (const f of result.findings) {
    if (f.level === "info") continue;
    out.push(`| ${f.level} | ${cell(f.host ?? "")} | ${cell(f.detail)} | \`${f.file.replace(/`/g, "'")}:${f.line}\` |`);
  }
  if (result.channels.length) {
    out.push("");
    out.push("| Agent | Channel | To | State | Turn off |");
    out.push("|---|---|---|---|---|");
    for (const c of result.channels) out.push(`| ${c.agent} | ${c.channel} | ${c.to} | ${c.on ? "on" : "off"} | \`${c.off}\` |`);
  }
  return out.join("\n");
}

export function toJson(result: SendsResult): Record<string, unknown> {
  return { schemaVersion: 1, tool: { name: "asitis", version: VERSION }, ...result, summary: summary(result) };
}
