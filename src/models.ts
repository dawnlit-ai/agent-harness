// What a renderer may import: the shapes the harness answers in and agy's
// model-id helpers, none of which reach Node.

export { AGENT_IDS, AGENT_NAMES } from './types.js';
export type { AgentId, AgentModel, AgentStatus, BuiltInAgentId, UsageWindow } from './types.js';
export {
    AGY_LEVELS,
    agyModelChoices,
    agyRoleName,
    agyRoleNames,
    isAgyOrchestrator,
    resolveAgyChoice,
    splitAgyModelId,
    splitAgyRoleName,
} from './agents/agy/models.js';
export type { AgyChoice } from './agents/agy/models.js';
