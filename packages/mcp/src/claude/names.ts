// Claude Code names that change between releases: tools, hook events, settings keys, bundled skills.
// One dated list, so a recheck is one diff. Read on 23 December 2026 with Claude Code 2.1.355
// installed:
// - Tools: the table at https://code.claude.com/docs/en/tools-reference. TaskOutput ("Removed in
//   v2.1.277") and SendFeedback ("Removed on December 7, 2026") are in that table but gone.
// - Task: "In version 2.1.63, the Task tool was renamed to Agent. Existing Task(...) references in
//   settings and agent definitions still work as aliases" (https://code.claude.com/docs/en/sub-agents).
// - Hook events: the "Hook events" section of https://code.claude.com/docs/en/hooks, and the list
//   Claude Code 2.1.355 prints when it skips an unknown event.
// - Settings keys: the key table at https://code.claude.com/docs/en/settings-reference (with each
//   key's scope) plus the properties of https://json.schemastore.org/claude-code-settings.json.
// - Bundled skills: the commands marked Skill at https://code.claude.com/docs/en/commands.
// - Not in the docs but present in the 2.1.355 binary, so not flagged: the TeamCreate and TeamDelete
//   tools (agent teams) and the autoDreamEnabled setting. Anything else unknown is only a note.
//
// Tested with claude -p on 2.1.355 (canary in the 0.4.14 PR): a subagent with tools "Read, LS,
// MultiEdit, bash, TodoRead, BashOutput, Task, Grep" started with Read, Task and Grep only, and one
// with "read, bash" started with no tools; hook matchers MultiEdit, LS and edit never fired while
// Edit and Read did. So removed names are not aliases (Task is the one exception) and names are
// case-sensitive.

export const CLAUDE_CODE_CHECKED = "Claude Code 2.1.355, docs read 23 December 2026";

export const CLAUDE_TOOLS: ReadonlySet<string> = new Set(
  `Agent Artifact AskUserQuestion Bash CodeHost CronCreate CronDelete CronList Edit EndConversation
EnterPlanMode EnterWorktree ExitPlanMode ExitWorktree Glob Grep ListAgents ListConnectors ListMcpResourcesTool
ListPlugins ListSkills LSP McpEvents Monitor NotebookEdit PowerShell propose_skills PushNotification Read
ReadMcpResourceTool ReadNotifications RemoteTrigger REPL ReportFindings ScheduleWakeup SearchMcpRegistry
SearchPlugins SearchSkills SendMessage SendUserFile ShareOnboardingGuide Skill SubagentHandback
SuggestConnectors SuggestPluginInstall SuggestSkills TaskCreate TaskGet TaskList TaskStop TaskUpdate TodoWrite
ToolSearch WaitForMcpServers WebFetch WebSearch Workflow Write Task
TeamCreate TeamDelete`.split(/\s+/),
);

/** Names Claude Code no longer has, with what to use instead. */
export const REMOVED_TOOLS: ReadonlyMap<string, string> = new Map([
  ["MultiEdit", "Edit"],
  ["LS", "Glob, or Bash with ls"],
  ["NotebookRead", "Read"],
  ["BashOutput", "Read on the task's output file"],
  ["TaskOutput", "Read on the task's output file"],
  ["KillBash", "TaskStop"],
  ["KillShell", "TaskStop"],
  ["TodoRead", "TodoWrite or TaskList"],
  ["SlashCommand", "Skill"],
  ["SendFeedback", ""],
  ["exit_plan_mode", "ExitPlanMode"],
]);

const BY_LOWER: ReadonlyMap<string, string> = new Map([...CLAUDE_TOOLS].map((t) => [t.toLowerCase(), t]));

export type ToolNameProblem =
  | { kind: "case"; right: string }
  | { kind: "removed"; instead: string }
  | { kind: "unknown" };

/**
 * What is wrong with a tool name, or null when Claude Code knows it. MCP tool names (mcp__...),
 * names that are not plain identifiers and wildcards are not judged here.
 */
export function toolNameProblem(name: string): ToolNameProblem | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) return null;
  if (name.startsWith("mcp__")) return null;
  if (CLAUDE_TOOLS.has(name)) return null;
  const removed = REMOVED_TOOLS.get(name);
  if (removed !== undefined) return { kind: "removed", instead: removed };
  const right = BY_LOWER.get(name.toLowerCase());
  if (right) return { kind: "case", right };
  return { kind: "unknown" };
}

/** The hook events, and whether each one filters on a tool name. */
export const HOOK_EVENTS: ReadonlyMap<string, "tool" | "other"> = new Map([
  ...["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "PermissionDenied"].map((e) => [e, "tool"] as const),
  ...`SessionStart Setup InstructionsLoaded UserPromptSubmit UserPromptExpansion PreSkillShellCommand MessageDisplay
PostToolBatch Notification SubagentStart SubagentStop TaskCreated TaskCompleted Stop StopFailure Interrupt TeammateIdle
ConfigChange CwdChanged DirectoryAdded FileChanged WorktreeCreate WorktreeRemove PreCompact PostCompact PreModelSwitch
PostModelSwitch SessionEnd Elicitation ElicitationResult`
    .split(/\s+/)
    .map((e) => [e, "other"] as const),
]);

const EVENT_BY_LOWER: ReadonlyMap<string, string> = new Map([...HOOK_EVENTS.keys()].map((e) => [e.toLowerCase(), e]));
/** The event a misspelled one most likely meant: same letters in another case, or one letter off. */
export function nearestEvent(name: string): string | undefined {
  const lower = name.toLowerCase();
  const same = EVENT_BY_LOWER.get(lower);
  if (same) return same;
  for (const [l, e] of EVENT_BY_LOWER) if (oneEditApart(l, lower)) return e;
  return undefined;
}

function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** Where a settings key may be set, from the settings reference's Scope column. */
export type KeyScope = "any" | "user-managed" | "managed" | "global" | "user-local-managed" | "user";

const keys = (scope: KeyScope, list: string): Array<[string, KeyScope]> => list.split(/\s+/).filter(Boolean).map((k) => [k, scope]);

export const SETTINGS_KEYS: ReadonlyMap<string, KeyScope> = new Map([
  ...keys("any", "autoDreamEnabled"),
  ...keys("any", `$schema advisorModel agent agentPushNotifEnabled allowedHttpHookUrls allowedMcpServers alwaysThinkingEnabled
apiKeyHelper attribution attributionProject autoCompactEnabled autoCompactWindow autoMemoryDirectory
autoMemoryEnabled autoScrollEnabled autoUpdatesChannel availableModels awaySummaryEnabled awsAuthRefresh
awsCredentialExport bashOutputMaxChars claudeMdExcludes cleanupPeriodDays companyAnnouncements
crossSessionInbound defaultShell deniedMcpServers disableAgentView disableAllHooks disableArtifact
disableAutoMode disableBundledSkills disableClaudeAiConnectors disableDeepLinkRegistration
disableRemoteControl disableSkillShellExecution disableWorkflows disabledMcpjsonServers editorMode effortLevel
emojiCompletionEnabled enableAllProjectMcpServers enableArtifact enableWorkflows enabledMcpjsonServers
enabledPlugins enforceAvailableModels env extraKnownMarketplaces fallbackModel fastMode
fastModePerSessionOptIn feedbackSurveyRate fileCheckpointingEnabled fileSuggestion forceLoginMethod
forceLoginOrgUUID gcpAuthRefresh hooks httpHookAllowedEnvVars idleCompaction includeCoAuthoredBy
includeGitInstructions inputNeededNotifEnabled isolatePeerMachines keybindingFlavor language maxEffortLevel
maxProseWidth minimumVersion model modelOverrides modelSettings otelHeadersHelper outputStyle permissions
plansDirectory prUrlTemplate precomputeCompactionEnabled preferredNotifChannel prefersReducedMotion
promptCacheTtl promptSuggestionEnabled remoteControlAtStartup requireCoworkFullVmSandbox respectGitignore
respondToBashCommands sandbox showClearContextOnPlanAccept showThinkingSummaries showTurnDuration
skillListingBudgetFraction skillListingMaxDescChars skillOverrides skipWebFetchPreflight skippedMarketplaces
skippedPlugins spinnerTipsEnabled spinnerTipsOverride spinnerVerbs statusLine subagentPromptCacheTtl
subagentStatusLine switchModelsOnFlag syntaxHighlightingDisabled taskOutputMaxChars teammateMode
terminalProgressBarEnabled terminalTitleFromRename theme timeFormat timeZone tui ultracode verbose viewMode
voice voiceEnabled wheelScrollAccelerationEnabled workflowKeywordTriggerEnabled workflowSizeGuideline worktree`),
  ...keys("user-local-managed", `skipDangerousModePermissionPrompt syncClaudeAiPlugins syncClaudeAiSkills useAutoModeDuringPlan`),
  ...keys("user-managed", `appendPlugins askUserQuestionTimeout autoContinueAtUsageLimit autoMode axScreenReader bashEditDiffEnabled
customHeadersHelper desktopSessionCleanupPeriodDays dialogExpiry feedbackDrafts footerLinksRegexes
forceLoginGatewayUrl modelPicker pluginConfigs prependPlugins processWrapper skipAutoPermissionPrompt
spellcheck sshConfigs sshHostCommands vimInsertModeRemaps`),
  ...keys("managed", `allowAllClaudeAiMcps allowClaudeInChromeWithManagedMcp allowManagedHooksOnly allowManagedMcpServersOnly
allowManagedPermissionRulesOnly allowMobileSimulatorToolsOutsideSandbox allowNestedModelAccessUnderForceLogin
allowedAdminConsoleOrgUUIDs allowedChannelPlugins allowedProviders attributionProjectPolicy
availableModelsMatch blockedMarketplaces browserExternalPageTools channelsEnabled claudeMd deniedModels
desktopMcpServersListScope disableBrowserExternalNavigation disableCommandPluginSources
disableDesktopLocalSessions disableDirectMcpSkills disableMobileSimulatorTools disableRemotePreviewScripts
disableSideloadFlags disableWindowsBashCommandSplit enforceAnthropicSignIn forceRemoteSettingsRefresh
gatewayInternalNetworks inferenceIdpOidc managedMcpServers managedSourcesBehavior modelPricing
parentSettingsBehavior pluginSuggestionMarketplaces pluginTrustMessage policyHelper requiredMaximumVersion
requiredMinimumVersion sshHostAllowlist strictKnownMarketplaces strictPluginOnlyCustomization
wslInheritsWindowsSettings`),
  ...keys("global", `autoConnectIde autoInstallIdeExtension claudeInChromeDefaultEnabled copyFullResponse copyOnSelect
defaultToAgentsView diffTool externalEditorContext leftArrowOpensAgents permissionExplainerEnabled
prStatusFooterEnabled showNotificationPreviews teammateDefaultModel`),
]);
