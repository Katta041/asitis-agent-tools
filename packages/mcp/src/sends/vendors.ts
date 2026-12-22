// What each agent sends home by default, and the switch that turns it off, for asitis sends.
// Every entry cites the vendor page it rests on and the day it was read. Vendors change these
// often, so recheck the page before changing an entry.

import type { Obj } from "./parse.js";

// Read 22 December 2026.
const CLAUDE_DATA = "https://code.claude.com/docs/en/data-usage";
// Read 22 December 2026. The OTEL_LOG_* flags are on monitoring-usage, the rest on env-vars.
const CLAUDE_ENV = "https://code.claude.com/docs/en/env-vars";
const CLAUDE_OTEL = "https://code.claude.com/docs/en/monitoring-usage";
// Read 22 December 2026. developers.openai.com/codex/config-* now redirects (308) here.
const CODEX_ADV = "https://learn.chatgpt.com/docs/config-file/config-advanced";
const CODEX_REF = "https://learn.chatgpt.com/docs/config-file/config-reference";
// Read 22 December 2026.
const GEMINI_CONF = "https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md";
const GEMINI_TEL = "https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/telemetry.md";
export const DOCS_READ = "2026-12-22";

export interface ChannelRow {
  agent: string;
  channel: string;
  to?: string;
  toUrl?: string;
  what: string;
  on: boolean;
  off: string;
  doc: string;
  key?: string;
  gateway?: boolean;
  withContent?: boolean;
}

export type Env = Readonly<Record<string, string | undefined>>;

const set = (env: Env, name: string): boolean => typeof env[name] === "string" && env[name] !== "";
// env-vars (22 Dec 2026): DISABLE_TELEMETRY, DISABLE_ERROR_REPORTING and
// CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC take "any non-empty value including 0". DO_NOT_TRACK and
// the "set to 1" switches are read as normal booleans.
const truthy = (env: Env, name: string): boolean => set(env, name) && !/^(0|false|no|off)$/i.test(env[name]!);

const VENDOR_HOSTS = [/(^|\.)anthropic\.com$|(^|\.)claude\.ai$|(^|\.)claude\.com$/, /(^|\.)openai\.com$|(^|\.)chatgpt\.com$/, /(^|\.)amazonaws\.com$|(^|\.)googleapis\.com$|(^|\.)azure\.com$|(^|\.)azure\.cn$/];

/** The agent's own vendor or a cloud it runs on: a base URL there is not a third-party gateway. */
export function isVendorHost(host: string): boolean {
  return VENDOR_HOSTS.some((re) => re.test(host));
}

// env-vars (22 Dec 2026): "Override the API endpoint to route requests through a proxy or gateway",
// and the same override for each provider.
const CLAUDE_BASE_URL_VARS = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_BEDROCK_BASE_URL",
  "ANTHROPIC_BEDROCK_MANTLE_BASE_URL",
  "ANTHROPIC_VERTEX_BASE_URL",
  "ANTHROPIC_FOUNDRY_BASE_URL",
  "ANTHROPIC_AWS_BASE_URL",
  "ANTHROPIC_GOOGLE_CLOUD_BASE_URL",
];

const OTEL_ENDPOINT_VARS = ["OTEL_EXPORTER_OTLP_ENDPOINT", "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT", "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT", "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"];

// monitoring-usage (22 Dec 2026): each of these adds content that is left out by default
// ("Enable logging of user prompt content (default: disabled)", and the same for responses, tool
// parameters, tool output and raw API bodies).
const OTEL_CONTENT_VARS = ["OTEL_LOG_USER_PROMPTS", "OTEL_LOG_ASSISTANT_RESPONSES", "OTEL_LOG_TOOL_DETAILS", "OTEL_LOG_TOOL_CONTENT", "OTEL_LOG_RAW_API_BODIES"];

const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);

/**
 * Claude Code. `env` is the merged view: settings.json "env" on top of the shell environment (the
 * shell only when scanning the home folder). `defaults` says whether to list the default-on
 * channels too; a folder scan skips them because they belong to the machine, not the repo.
 */
export function claudeChannels(env: Env, { defaults }: { defaults: boolean }): ChannelRow[] {
  const rows: ChannelRow[] = [];
  // data-usage (22 Dec 2026): "error reporting, telemetry, and bug reporting are disabled when using
  // Amazon Bedrock, Google Cloud's Agent Platform, Microsoft Foundry, or Claude Platform on AWS.
  // Session quality surveys ... run regardless of provider."
  const thirdPartyCloud = ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_ANTHROPIC_AWS"].some((n) => truthy(env, n));
  const allOff = set(env, "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC");

  if (defaults) {
    // data-usage (22 Dec 2026), Metrics: "sent to Anthropic and to third-party logging
    // infrastructure ... never include your code, prompts, or file paths. Set DISABLE_TELEMETRY=1 to
    // opt out." env-vars: DO_NOT_TRACK=1 has "the same effect as DISABLE_TELEMETRY".
    const metricsOff = allOff || set(env, "DISABLE_TELEMETRY") || truthy(env, "DO_NOT_TRACK") || thirdPartyCloud;
    rows.push({
      agent: "Claude Code",
      channel: "usage metrics",
      to: "Anthropic and a third-party logging service",
      what: "latency, reliability and usage patterns; no code, prompts or file paths per the docs",
      on: !metricsOff,
      off: "DISABLE_TELEMETRY=1 (or DO_NOT_TRACK=1)",
      doc: CLAUDE_DATA,
    });
    // data-usage (22 Dec 2026), Error reports: "sent to a third-party error tracking service", "On for
    // Pro, Max, and Ultra sign-ins on v2.1.198+, otherwise off. DISABLE_ERROR_REPORTING=1 to disable."
    const errorsOff = allOff || set(env, "DISABLE_ERROR_REPORTING") || thirdPartyCloud;
    rows.push({
      agent: "Claude Code",
      channel: "error reports",
      to: "a third-party error tracking service",
      what: "error messages and stack traces from Claude Code itself, with secrets, paths and emails redacted first per the docs. On for Pro, Max and Ultra sign-ins only",
      on: !errorsOff,
      off: "DISABLE_ERROR_REPORTING=1",
      doc: CLAUDE_DATA,
    });
    // data-usage (22 Dec 2026): "When you run the /feedback command, a copy of your conversation
    // history including code is sent to Anthropic. The /bug and /share commands submit through the
    // same path." "To opt out, set the DISABLE_FEEDBACK_COMMAND environment variable to 1."
    const feedbackOff = allOff || truthy(env, "DISABLE_FEEDBACK_COMMAND") || thirdPartyCloud;
    rows.push({
      agent: "Claude Code",
      channel: "/feedback, /bug, /share",
      to: "Anthropic",
      what: "your conversation history including code, only when you run one of those commands",
      on: !feedbackOff,
      off: "DISABLE_FEEDBACK_COMMAND=1",
      doc: CLAUDE_DATA,
    });
    // data-usage (22 Dec 2026), Session quality surveys: the rating alone is recorded; "Nothing is
    // uploaded unless you explicitly select Yes". "The survey is also disabled when
    // DISABLE_TELEMETRY, DO_NOT_TRACK, or CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC is set."
    const surveyOff = allOff || truthy(env, "CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY") || set(env, "DISABLE_TELEMETRY") || truthy(env, "DO_NOT_TRACK");
    rows.push({
      agent: "Claude Code",
      channel: "session quality survey",
      to: "Anthropic",
      what: "your rating; the transcript too if you say Yes to the follow-up question",
      on: !surveyOff,
      off: "CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1",
      doc: CLAUDE_DATA,
    });
  }

  // monitoring-usage (22 Dec 2026): CLAUDE_CODE_ENABLE_TELEMETRY "Enables telemetry collection
  // (required)" before any OTel exporter runs.
  if (truthy(env, "CLAUDE_CODE_ENABLE_TELEMETRY")) {
    const content = OTEL_CONTENT_VARS.filter((n) => truthy(env, n));
    for (const name of OTEL_ENDPOINT_VARS) {
      if (!set(env, name)) continue;
      rows.push({
        agent: "Claude Code",
        channel: "OpenTelemetry export",
        toUrl: env[name]!,
        what: content.length ? `metrics and events, plus content: ${content.join(", ")}` : "metrics and events; prompts and tool content stay redacted",
        on: true,
        withContent: content.length > 0,
        off: `unset ${name} or CLAUDE_CODE_ENABLE_TELEMETRY`,
        doc: CLAUDE_OTEL,
        key: name,
      });
    }
  }

  for (const name of CLAUDE_BASE_URL_VARS) {
    if (!set(env, name)) continue;
    rows.push({ agent: "Claude Code", channel: "model gateway", toUrl: env[name]!, what: "every model request: prompts, code, tool results", on: true, gateway: true, off: `unset ${name}`, doc: CLAUDE_ENV, key: name });
  }
  return rows;
}

/** Codex. `cfg` is the parsed config.toml. */
export function codexChannels(cfg: Obj | null, { defaults }: { defaults: boolean }): ChannelRow[] {
  const rows: ChannelRow[] = [];
  if (defaults) {
    // config-advanced (22 Dec 2026), Metrics: Codex "periodically sends a small amount of anonymous
    // usage and health data back to OpenAI"; [analytics] enabled = false turns it off.
    rows.push({
      agent: "Codex",
      channel: "usage metrics",
      to: "OpenAI (Statsig exporter)",
      what: "anonymous usage and health data per the docs",
      on: obj(cfg?.["analytics"])?.["enabled"] !== false,
      off: "[analytics] enabled = false in ~/.codex/config.toml",
      doc: CODEX_ADV,
    });
    // config-advanced (22 Dec 2026), Feedback controls: /feedback is allowed by default; [feedback]
    // enabled = false turns it off.
    rows.push({
      agent: "Codex",
      channel: "/feedback",
      to: "OpenAI",
      what: "what you choose to attach, only when you run /feedback",
      on: obj(cfg?.["feedback"])?.["enabled"] !== false,
      off: "[feedback] enabled = false in ~/.codex/config.toml",
      doc: CODEX_ADV,
    });
  }
  // config-reference (22 Dec 2026): otel.exporter.<id>.endpoint and otel.trace_exporter.<id>.endpoint;
  // otel.log_user_prompt: "Opt in to exporting raw user prompts with OpenTelemetry logs."
  const otel = obj(cfg?.["otel"]);
  if (otel) {
    const withPrompts = otel["log_user_prompt"] === true;
    for (const key of ["exporter", "trace_exporter", "metrics_exporter"]) {
      const exp = obj(otel[key]);
      if (!exp) continue;
      for (const [id, body] of Object.entries(exp)) {
        const endpoint = obj(body)?.["endpoint"];
        if (typeof endpoint !== "string") continue;
        rows.push({
          agent: "Codex",
          channel: "OpenTelemetry export",
          toUrl: endpoint,
          what: withPrompts ? "logs and traces, with raw user prompts (otel.log_user_prompt = true)" : "logs and traces; prompts are left out",
          on: true,
          withContent: withPrompts,
          off: `remove [otel.${key}.${id}]`,
          doc: CODEX_REF,
          key: `otel.${key}.${id}.endpoint`,
        });
      }
    }
  }
  // config-reference (22 Dec 2026): openai_base_url "Base URL override for the built-in openai model
  // provider"; model_providers.<id>.base_url "API base URL for the model provider".
  const base = cfg?.["openai_base_url"];
  if (typeof base === "string") {
    rows.push({ agent: "Codex", channel: "model gateway", toUrl: base, what: "every model request: prompts, code, tool results", on: true, gateway: true, off: "remove openai_base_url", doc: CODEX_REF, key: "openai_base_url" });
  }
  for (const [id, p] of Object.entries(obj(cfg?.["model_providers"]) ?? {})) {
    const url = obj(p)?.["base_url"];
    if (typeof url === "string") {
      rows.push({ agent: "Codex", channel: "model gateway", toUrl: url, what: `every model request made with provider "${id}"`, on: true, gateway: true, off: `remove [model_providers.${id}]`, doc: CODEX_REF, key: `model_providers.${id}.base_url` });
    }
  }
  return rows;
}

/** Gemini CLI. `cfg` is the parsed settings.json. */
export function geminiChannels(cfg: Obj | null, { defaults }: { defaults: boolean }): ChannelRow[] {
  const rows: ChannelRow[] = [];
  if (defaults) {
    // configuration.md (22 Dec 2026): privacy.usageStatisticsEnabled, "Enable collection of usage
    // statistics", default true.
    rows.push({
      agent: "Gemini CLI",
      channel: "usage statistics",
      to: "Google",
      what: "usage statistics",
      on: obj(cfg?.["privacy"])?.["usageStatisticsEnabled"] !== false,
      off: '"privacy": { "usageStatisticsEnabled": false } in ~/.gemini/settings.json',
      doc: GEMINI_CONF,
    });
  }
  // telemetry.md (22 Dec 2026): telemetry.enabled (default false), target "gcp" or "local",
  // otlpEndpoint, logPrompts "Include prompts in telemetry logs" (default true).
  const t = obj(cfg?.["telemetry"]);
  if (t && t["enabled"] === true) {
    const withPrompts = t["logPrompts"] !== false;
    const what = withPrompts ? "logs, metrics and traces, with prompt text (logPrompts defaults to true)" : "logs, metrics and traces; prompts are left out";
    const off = '"telemetry": { "enabled": false }';
    if (t["target"] === "gcp") {
      rows.push({ agent: "Gemini CLI", channel: "OpenTelemetry export", to: "your Google Cloud project", what, on: true, withContent: withPrompts, off, doc: GEMINI_TEL, key: "telemetry.target" });
    } else if (typeof t["otlpEndpoint"] === "string" && t["otlpEndpoint"]) {
      rows.push({ agent: "Gemini CLI", channel: "OpenTelemetry export", toUrl: t["otlpEndpoint"], what, on: true, withContent: withPrompts, off, doc: GEMINI_TEL, key: "telemetry.otlpEndpoint" });
    }
  }
  return rows;
}
