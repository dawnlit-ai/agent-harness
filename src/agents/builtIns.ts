import type { AgentDefinition } from '../agent.js';
import { findAgent, type LocateOptions } from '../system/locate.js';
import type { BuiltInAgentId } from '../types.js';
import { agyAgent } from './agy/agent.js';
import { claudeAgent } from './claude/agent.js';
import { codexAgent } from './codex/agent.js';

/** The agents every harness knows, in the order it lists them. */
export const BUILT_IN_AGENTS: readonly AgentDefinition[] = [claudeAgent, agyAgent, codexAgent];

/**
 * Where a built-in agent's CLI, or that of an agent's definition, is installed:
 * where its own installer puts it, else where most installers do, else the
 * first on the PATH. Null when there is none.
 */
export function locateAgent(
    agent: BuiltInAgentId | Pick<AgentDefinition, 'id' | 'command' | 'installPaths'>,
    options: LocateOptions = {},
): string | null {
    const definition = typeof agent === 'string' ? BUILT_IN_AGENTS.find((a) => a.id === agent) : agent;
    if (!definition) throw new Error(`There is no agent "${String(agent)}".`);
    return findAgent(definition, options);
}
