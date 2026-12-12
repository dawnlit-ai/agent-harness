import type { AgentDefinition } from './agent.js';
import { BUILT_IN_AGENTS } from './agents/builtIns.js';
import type { AgentStreamReader } from './events.js';
import { type ListCache, listCache } from './listCache.js';
import { findAgent } from './system/locate.js';
import type { AgentId, AgentModel, AgentStatus, UsageWindow } from './types.js';

/** What the harness takes from the app around it. */
export interface HarnessHost {
    /**
     * Agents the app adds to the built-in ones, listed after them. One with a
     * built-in agent's id takes its place.
     */
    agents?: readonly AgentDefinition[];

    /**
     * The binary the app names for the agent — from its settings, say. Empty or
     * absent, it is looked for where the agent's installer puts it, then on the PATH.
     */
    executable?(id: AgentId): string | undefined;
}

export interface AgentHarness {
    /** Each agent the harness knows, built-in ones first: what to list in Settings. */
    agents(): { id: AgentId; name: string }[];

    /** The binary a run of the agent would start: the one the app names, else the one found. Null when there is none. */
    locate(id: AgentId): string | null;

    /** Where the agent is installed, whatever path the app names. Null when it is nowhere. */
    detect(id: AgentId): string | null;

    /**
     * The models the agent offers, asked of it and reused for ten minutes, or
     * asked again when `refresh` is set. Rejects, saying why, when it cannot list
     * them: not installed, or not signed in.
     */
    models(id: AgentId, options?: { refresh?: boolean }): Promise<AgentModel[]>;

    /**
     * How much of the agent's plan is used, asked of it now. Empty when it reports
     * no limits, as for an API key. Rejects, saying why, when it cannot be asked.
     */
    usage(id: AgentId, options?: { signal?: AbortSignal }): Promise<UsageWindow[]>;

    /**
     * The agent's version, sign-in and usage, asked of it now. A check of it
     * already under way is joined rather than started again. Never rejects for a
     * known agent: what went wrong is the detail.
     */
    status(id: AgentId): Promise<AgentStatus>;

    /** What the last check of the agent found, to show while the next one runs. Null before the first. */
    lastStatus(id: AgentId): AgentStatus | null;

    /**
     * The status the agent would have at `executable` — a path typed but not yet
     * saved, say; empty is the one found. Neither joins `status` nor is kept as
     * `lastStatus`. Never rejects for a known agent: what went wrong is the detail.
     */
    test(id: AgentId, executable: string): Promise<AgentStatus>;

    /**
     * When the usage limit the model draws on lifts, or 0 when it is free to go,
     * as far as the agent last said. Claude's limit belongs to the login and
     * Codex's to the account, so each holds every model alike; agy's belongs to a
     * group of models.
     */
    heldUntil(id: AgentId, model: string): number;

    /** A reader for one run of the agent: what it prints, read into the same events as every agent's. */
    reader(id: AgentId): AgentStreamReader;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** How long a check is waited for before its status says it did not answer: longer than the built-in agents' own. */
const CHECK_TIMEOUT_MS = 60_000;

export function createAgentHarness(host: HarnessHost = {}): AgentHarness {
    // A Map keeps a built-in agent's place when one the app adds takes it.
    const known = new Map<AgentId, AgentDefinition>();
    for (const agent of [...BUILT_IN_AGENTS, ...(host.agents ?? [])]) known.set(agent.id, agent);

    const agentOf = (id: AgentId): AgentDefinition => {
        const agent = known.get(id);
        if (!agent) throw new Error(`There is no agent "${id}".`);
        return agent;
    };

    const notInstalled = (agent: AgentDefinition): string =>
        agent.notInstalled ?? `${agent.name} is not installed: it is neither where its installer puts it nor on the PATH.`;

    const locate = (id: AgentId): string | null => {
        const agent = agentOf(id);
        return host.executable?.(id)?.trim() || findAgent(agent);
    };

    /** The agent and the binary to ask, or a rejection saying it is not installed. */
    const found = (id: AgentId): { agent: AgentDefinition; exe: string } => {
        const agent = agentOf(id);
        const exe = locate(id);
        if (!exe) throw new Error(notInstalled(agent));
        return {agent, exe};
    };

    /** Each agent's model list, reused while it is fresh. */
    const lists = new Map<AgentId, ListCache<AgentModel[]>>();
    const listOf = (id: AgentId): ListCache<AgentModel[]> => {
        let list = lists.get(id);
        if (!list) lists.set(id, (list = listCache<AgentModel[]>()));
        return list;
    };

    /** How the agent stands where `where` finds it, never a rejection: not even when finding it throws. */
    async function check(agent: AgentDefinition, where: () => string | null): Promise<AgentStatus> {
        let exe: string | null = null;
        const stood = (how: Pick<AgentStatus, 'version' | 'ready' | 'detail' | 'usage'>): AgentStatus =>
            ({id: agent.id, name: agent.name, executable: exe ?? '', ...how});
        const stop = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            exe = where();
            if (!exe) return stood({version: null, ready: false, detail: notInstalled(agent), usage: []});
            // A check that never settles would hold every later status of the agent, as each joins it.
            const late = new Promise<never>((_, reject) => {
                timer = setTimeout(() => {
                    const error = new Error(`${agent.name} did not answer within ${CHECK_TIMEOUT_MS / 1000} seconds.`);
                    stop.abort(error);
                    reject(error);
                }, CHECK_TIMEOUT_MS);
            });
            const {version, ready, detail, usage = [], models} = await Promise.race([
                agent.check(exe, {signal: stop.signal}),
                late,
            ]);
            if (models) listOf(agent.id).set(exe, models);
            return stood({version, ready, detail, usage});
        } catch (e) {
            return stood({version: null, ready: false, detail: messageOf(e), usage: []});
        } finally {
            clearTimeout(timer);
        }
    }

    const checking = new Map<AgentId, Promise<AgentStatus>>();
    const last = new Map<AgentId, AgentStatus>();

    return {
        agents: () => [...known.values()].map(({id, name}) => ({id, name})),
        locate,
        detect: (id) => findAgent(agentOf(id)),
        models: async (id, {refresh = false} = {}) => {
            const {agent, exe} = found(id);
            const ask = agent.models;
            // With nothing of its own to ask, it gives what its last check listed while that is fresh.
            if (!ask) return listOf(id).get(exe, async () => [], false);
            // Asked on the definition, as each of its methods is, so a class's keeps its `this`.
            return listOf(id).get(exe, async () => ask.call(agent, exe), refresh);
        },
        usage: async (id, {signal} = {}) => {
            const {agent, exe} = found(id);
            return agent.usage ? agent.usage(exe, signal ? {signal} : {}) : [];
        },
        status: (id) => {
            let agent: AgentDefinition;
            try {
                agent = agentOf(id);
            } catch (e) {
                return Promise.reject(e);
            }
            const under = checking.get(id);
            if (under) return under;
            const asked = check(agent, () => locate(id))
                .then((status) => {
                    last.set(id, status);
                    return status;
                })
                .finally(() => checking.delete(id));
            checking.set(id, asked);
            return asked;
        },
        lastStatus: (id) => last.get(id) ?? null,
        test: async (id, executable) => {
            const agent = agentOf(id);
            return check(agent, () => executable.trim() || findAgent(agent));
        },
        heldUntil: (id, model) => agentOf(id).heldUntil?.(model) ?? 0,
        reader: (id) => {
            const agent = agentOf(id);
            if (!agent.reader) throw new Error(`${agent.name} has no reader for its runs.`);
            return agent.reader();
        },
    };
}
