import type { Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentCheck, AgentDefinition } from './agent.js';
import { usageHeldUntil } from './claudeLimit.js';
import { claudeStreamReader } from './claudeStream.js';
import { agentEnv, isLauncherScript, runCommand } from './command.js';
import { launcherTarget } from './locate.js';
import { AGENT_NAMES, type AgentModel, type UsageWindow } from './types.js';

/**
 * Claude Code, asked about itself through the Claude Agent SDK: its models, who
 * it is signed in as, and its plan's usage. The SDK is the app's to install, and
 * is loaded only when Claude is asked something.
 */

/** Where to get Claude Code, which the app runs but does not ship. */
const INSTALL_URL = 'https://code.claude.com/docs/en/setup';

export const CLAUDE_NOT_INSTALLED = `Claude Code is not installed. Install it (${INSTALL_URL}), then run claude in a terminal and sign in.`;

/** What Claude's status says, and what asking Claude rejects with, when the app has no Agent SDK. */
export const CLAUDE_SDK_NOT_INSTALLED = 'The Claude Agent SDK is not installed: npm install @anthropic-ai/claude-agent-sdk@latest';

/** Long enough for Claude Code's first start after it has updated itself. */
const TIMEOUT_MS = 30_000;

/**
 * The binary as the Agent SDK takes it. The SDK starts it directly, which Node
 * cannot do with a launcher script, so npm's `claude.cmd` is followed to the
 * program or `cli.js` it starts.
 */
export function sdkExecutable(exe: string): string {
    if (!isLauncherScript(exe)) return exe;
    const target = launcherTarget(exe);
    if (!target) throw new Error(`${exe} is a launcher script the Claude Agent SDK cannot start. Point the app at claude.exe instead.`);
    return target;
}

/** The Agent SDK, loaded the first time Claude is asked something. */
async function loadSdk() {
    try {
        return await import('@anthropic-ai/claude-agent-sdk');
    } catch (e) {
        // Only the SDK itself missing: a package it needs, missing, is a broken install, said as Node says it.
        const error = e as NodeJS.ErrnoException;
        if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes('\'@anthropic-ai/claude-agent-sdk\'')) {
            throw new Error(CLAUDE_SDK_NOT_INSTALLED);
        }
        throw e;
    }
}

/** Asks the CLI something about itself, in a session that never runs a turn. */
async function askIdle<T>(exe: string, ask: (q: Query) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const {query} = await loadSdk();

    // A prompt stream that never yields: the CLI answers control requests and is
    // closed before it runs anything, so asking costs nothing.
    let release = (): void => {
    };
    const held = new Promise<void>((resolve) => (release = resolve));

    async function* nothing(): AsyncGenerator<SDKUserMessage> {
        await held;
    }

    const q = query({
        prompt: nothing(),
        options: {
            // What a run is started with, so the answer is the one a run would get.
            pathToClaudeCodeExecutable: sdkExecutable(exe),
            env: agentEnv(),
            settingSources: [],
            strictMcpConfig: true,
            mcpServers: {},
            tools: [],
            persistSession: false,
        },
    });

    const stop = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]);
    let onStop = (): void => {
    };
    const stopped = new Promise<never>((_, reject) => {
        onStop = () => {
            const late = (stop.reason as Error | undefined)?.name === 'TimeoutError';
            reject(new Error(late ? `Claude Code did not answer within ${TIMEOUT_MS / 1000} seconds` : 'Cancelled'));
        };
        if (stop.aborted) onStop();
        else stop.addEventListener('abort', onStop, {once: true});
    });
    try {
        return await Promise.race([ask(q), stopped]);
    } finally {
        stop.removeEventListener('abort', onStop);
        release();
        q.close();
    }
}

/** The models the Claude login offers, asked of the CLI so the list never goes stale. */
export async function claudeModels(exe: string): Promise<AgentModel[]> {
    const models = await askIdle(exe, (q) => q.supportedModels());
    return models.map((m) => ({
        id: m.value,
        label: m.displayName,
        description: m.description,
        ...(m.resolvedModel ? {resolvedModel: m.resolvedModel} : {}),
        efforts: m.supportsEffort ? [...(m.supportedEffortLevels ?? [])] : [],
    }));
}

/** The version `claude --version` leads with: "<version> (Claude Code)". */
async function versionOf(exe: string): Promise<string | null> {
    const said: string[] = [];
    try {
        const exited = await runCommand(exe, ['--version'], {
            signal: AbortSignal.timeout(TIMEOUT_MS),
            onLine: (line) => said.push(line),
        });
        if (exited.code !== 0) return null;
    } catch {
        return null;
    }
    return said[0]?.trim().split(/\s+/)[0] || null;
}

/*
 * What is read of the Agent SDK's `AccountInfo` and of its usage answer,
 * declared here rather than imported so the published types need no SDK: it is
 * an optional peer, and an app without it must still typecheck. The SDK's own
 * answers are handed to these below, so a change to them still fails the build.
 */

export interface ClaudeAccount {
    email?: string;
    subscriptionType?: string;
    apiKeySource?: string;
    apiProvider?: string;
}

/** One of the plan's limits. */
type PlanLimit = { utilization: number | null; resets_at: string | null } | null | undefined;

export interface ClaudeUsage {
    rate_limits: {
        five_hour?: PlanLimit;
        seven_day?: PlanLimit;
        seven_day_opus?: PlanLimit;
        seven_day_sonnet?: PlanLimit;
        model_scoped?: { display_name: string; utilization: number | null; resets_at: string | null }[];
    } | null;
}

/** Who a run would be billed to, or null when it has nothing to sign its requests with. */
export function signedInAs(account: ClaudeAccount): string | null {
    if (account.email) return [`Signed in as ${account.email}`, account.subscriptionType].filter(Boolean).join(' · ');
    if (account.apiKeySource && account.apiKeySource !== 'none') return `Using an API key from ${account.apiKeySource}`;
    // Bedrock, Vertex and the rest sign requests with their own cloud credentials.
    if (account.apiProvider && account.apiProvider !== 'firstParty') return `Through ${account.apiProvider}`;
    return null;
}

/** The plan's limits that carry a figure, each as "<models> · <window>". None for an API key. */
export function planUsage(usage: ClaudeUsage | null): UsageWindow[] {
    const limits = usage?.rate_limits;
    if (!limits) return [];
    const named: [string, PlanLimit][] = [
        ['All models · 5 hours', limits.five_hour],
        ['All models · week', limits.seven_day],
        ['Opus · week', limits.seven_day_opus],
        ['Sonnet · week', limits.seven_day_sonnet],
        ...(limits.model_scoped ?? []).map((m): [string, PlanLimit] => [`${m.display_name} · week`, m]),
    ];
    return named.flatMap(([label, limit]) =>
        limit && limit.utilization !== null
            ? [{label, percentUsed: limit.utilization, resetsAt: limit.resets_at}]
            : [],
    );
}

/** Experimental in the SDK, so a CLI that cannot answer it just shows no usage. */
const askUsage = (q: Query): Promise<ClaudeUsage | null> =>
    q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({skipBehaviors: true}).catch(() => null);

/** The plan's usage as it stands. */
export async function claudeUsage(exe: string, signal?: AbortSignal): Promise<UsageWindow[]> {
    return planUsage(await askIdle(exe, askUsage, signal));
}

/** Its version, whether it is signed in, and its plan's usage — asked as a run would. */
export async function claudeCheck(exe: string): Promise<AgentCheck> {
    const asked = askIdle(exe, async (q) => {
        const account = await q.accountInfo();
        const usage = signedInAs(account) ? await askUsage(q) : null;
        return {account, usage};
    });
    const [version, answer] = await Promise.all([
        versionOf(exe),
        asked.catch((e: unknown) => (e instanceof Error ? e : new Error(String(e)))),
    ]);
    if (answer instanceof Error) {
        const noSdk = answer.message === CLAUDE_SDK_NOT_INSTALLED;
        const missing = /ENOENT|not found/i.test(answer.message);
        return {
            version,
            ready: false,
            detail: noSdk ? answer.message : missing ? `Not found at ${exe}.` : `It did not start: ${answer.message}`,
            usage: [],
        };
    }
    const who = signedInAs(answer.account);
    return {
        version,
        ready: who !== null,
        detail: who ?? 'Not signed in. Run claude in a terminal and sign in with /login.',
        usage: planUsage(answer.usage),
    };
}

/**
 * Claude Code, as the harness knows it. Its usage limit belongs to the login, so
 * it holds every model alike. Frozen, as every harness shares it: change it by
 * spreading it into a new definition.
 */
export const claudeAgent: Readonly<AgentDefinition> = Object.freeze<AgentDefinition>({
    id: 'claude',
    name: AGENT_NAMES.claude,
    notInstalled: CLAUDE_NOT_INSTALLED,
    check: claudeCheck,
    models: claudeModels,
    usage: (exe, {signal}) => claudeUsage(exe, signal),
    heldUntil: () => usageHeldUntil(),
    reader: claudeStreamReader,
});
