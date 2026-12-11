// The public API. Listed explicitly rather than `export *`, so the package
// exposes only what it means to support; the `exports` map in package.json
// closes the deep-import path around it.

// The harness: each agent found, and asked for its models, usage and status.
export { createAgentHarness } from './harness.js';
export type { AgentHarness, HarnessHost } from './harness.js';

// An agent CLI as the harness is taught it: the built-in ones, and the shape an app's own takes.
export type { AgentCheck, AgentDefinition } from './agent.js';
export { claudeAgent } from './claude.js';
export { agyAgent } from './agy.js';
export { codexAgent } from './codex.js';

// What it answers in.
export { AGENT_IDS, AGENT_NAMES } from './types.js';
export type { AgentId, AgentModel, AgentStatus, BuiltInAgentId, UsageWindow } from './types.js';

// Finding an agent without a harness, and what to say when it is not there.
export { locateAgent } from './builtIns.js';
export type { LocateOptions } from './locate.js';
export { CLAUDE_NOT_INSTALLED, CLAUDE_SDK_NOT_INSTALLED, sdkExecutable } from './claude.js';
export { AGY_NOT_INSTALLED, agyQuotaGroup } from './agy.js';
export { CODEX_NOT_INSTALLED } from './codex.js';

// agy's model ids, read and chosen between, and the names an Orchestrator's two models go by.
export {
    AGY_LEVELS,
    agyModelChoices,
    agyRoleName,
    agyRoleNames,
    isAgyOrchestrator,
    resolveAgyChoice,
    splitAgyModelId,
    splitAgyRoleName,
} from './agyModels.js';
export type { AgyChoice } from './agyModels.js';

// What a run says as it goes, read into the same events from every agent.
export { agyStreamReader } from './agyStream.js';
export { claudeStreamReader } from './claudeStream.js';
export { codexStreamReader } from './codexStream.js';
export type { CodexStreamReader } from './codexStream.js';
export type { AgentEvent, AgentResult, AgentStreamReader, AgentToolCall, AgentUsage } from './events.js';

// agy's own files, the rules its permission settings take, and an Orchestrator's two models.
export { agyHome, agyOrchestrator, agyRule, agySettingsFile } from './agyConfig.js';
export type { AgyOrchestratorRoles } from './agyConfig.js';
export { pathSpellings } from './spellings.js';

// Codex's own files, the `-c` settings a run takes, and the Windows sandbox it is set up with.
export { codexConfig, codexConfigFile, codexHome, codexWindowsSandbox } from './codexConfig.js';
export type { CodexConfigValue } from './codexConfig.js';

// Starting an agent's CLI, Windows' launcher scripts included.
export { agentEnv, killTree, runCommand, spawnAgent } from './command.js';
export type { CommandOptions, Exited, SpawnAgentOptions } from './command.js';
export { withToolPath } from './toolPath.js';

// Claude's usage limit, which belongs to the login rather than to one run, and Codex's, as a run words it.
export { clock, holdUsage, usageHeldUntil, usageLimit, waitForUsage } from './claudeLimit.js';
export type { UsageLimit } from './claudeLimit.js';
export { codexUsageLimit } from './codexLimit.js';
export type { CodexUsageLimit } from './codexLimit.js';

// A list asked of an agent, reused while it is fresh.
export { listCache } from './listCache.js';
export type { ListCache } from './listCache.js';
