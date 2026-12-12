import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { AgentCheck, AgentDefinition } from '../../agent.js';
import { isObject, type Loose } from '../../loose.js';
import { killTree, runCommand, spawnAgent } from '../../system/command.js';
import { AGENT_NAMES, type AgentModel, type UsageWindow } from '../../types.js';
import { codexHome } from './config.js';
import { codexHeldUntil, noteUsage } from './limit.js';
import { codexStreamReader } from './stream.js';

/**
 * The Codex CLI (`codex`), asked about itself through its app server (`codex
 * app-server`, JSON-RPC a line at a time on stdin and stdout): who is signed in,
 * the models the account offers, and how much of its plan's limits is used.
 * Nothing it is asked runs on a model.
 */

export const CODEX_NOT_INSTALLED = 'Not installed: Codex is neither where its installer puts it nor on the PATH.';

/** Long enough for the app server to start and ask OpenAI for the account, its limits and models. */
const APP_SERVER_TIMEOUT_MS = 45_000;

/** How the harness introduces itself to the app server, which puts it in the user agent of what it asks. */
const CLIENT = {name: 'agent-harness', title: 'agent-harness', version: harnessVersion()};

function harnessVersion(): string {
    try {
        // From dist/agents/codex/, the package's own.
        return String(createRequire(import.meta.url)('../../../package.json').version);
    } catch {
        return '0.0.0';
    }
}

/** One answer of the app server: its result, or what went wrong. */
interface Answer {
    result?: Loose;
    error?: { message?: string };
}

const lastLine = (text: string): string => text.trim().split('\n').at(-1)?.trim() ?? '';

/** Why Codex could not be asked, from the error its start or its answer ended in. */
function unreachable(e: unknown, exe: string): string {
    const error = e as NodeJS.ErrnoException;
    if (error.code === 'ENOENT') return `Not found at ${exe}.`;
    return error.message;
}

/** A `codex app-server` started for the harness, asked one call after another. */
interface AppServer {
    /**
     * Codex's answer to one call, which is an error when Codex answered with
     * one. Rejects when the server could not start, exits, is cancelled or
     * does not answer in time, before it answers.
     */
    ask(method: string, params?: Loose): Promise<Answer>;
}

/**
 * Starts `codex app-server`, gives it to `use`, and stops it once what `use`
 * returns has settled. Within APP_SERVER_TIMEOUT_MS of starting it, or until
 * `signal` aborts, it answers; then whatever is still asked rejects.
 */
async function withAppServer<T>(exe: string, signal: AbortSignal | undefined, use: (server: AppServer) => Promise<T>): Promise<T> {
    const timeout = AbortSignal.timeout(APP_SERVER_TIMEOUT_MS);
    const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
    if (stop.aborted) throw new Error('Codex was not asked: the request was cancelled.');
    // Out of any folder of the user's, which Codex would otherwise take for a project.
    const child: ChildProcessWithoutNullStreams = spawnAgent(exe, ['app-server'], {cwd: homedir()});

    const waiting = new Map<number, { resolve(answer: Answer): void; reject(e: unknown): void }>();
    let stopped: unknown;
    let stderr = '';
    let lastId = 0;
    /** Ends every call still asked, and every call asked from now on, with `reason`. */
    const end = (reason: unknown): void => {
        if (stopped) return;
        stopped = reason;
        stop.removeEventListener('abort', abort);
        killTree(child);
        for (const call of waiting.values()) call.reject(reason);
        waiting.clear();
    };
    const abort = (): void => end(new Error(timeout.aborted
        ? `Codex did not answer within ${APP_SERVER_TIMEOUT_MS / 1000} seconds.`
        : 'Asking Codex was cancelled.'));
    stop.addEventListener('abort', abort, {once: true});

    createInterface({input: child.stdout}).on('line', (line) => {
        let message: unknown;
        try {
            message = JSON.parse(line);
        } catch {
            return;
        }
        // Answers carry their call's id; notifications carry none, and initialize's is 0.
        if (!isObject(message) || typeof message.id !== 'number') return;
        const call = waiting.get(message.id);
        if (!call) return;
        waiting.delete(message.id);
        call.resolve({result: message.result, error: message.error});
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
    child.on('error', (e) => end(e));
    child.on('close', (code) => end(new Error(lastLine(stderr) || `codex app-server exited with ${code}.`)));
    child.stdin.on('error', () => undefined);
    const send = (message: Loose): void => void child.stdin.write(JSON.stringify(message) + '\n');
    // stdin stays open: the server stops when it closes, perhaps before it has answered.
    send({id: 0, method: 'initialize', params: {clientInfo: CLIENT}});
    send({method: 'initialized'});

    const server: AppServer = {
        ask: (method, params = {}) => new Promise((resolve, reject) => {
            if (stopped) {
                reject(stopped);
                return;
            }
            const id = ++lastId;
            waiting.set(id, {resolve, reject});
            send({id, method, params});
        }),
    };
    try {
        return await use(server);
    } finally {
        end(new Error('Codex was asked after the harness was done asking it.'));
    }
}

/**
 * Every page of `model/list` as one answer, each page asked with the cursor the
 * one before it ended in, or the first error Codex answered with.
 */
async function listModels(server: AppServer): Promise<Answer> {
    const data: unknown[] = [];
    const asked = new Set<string>();
    let cursor: string | undefined;
    do {
        const answer = await server.ask('model/list', cursor ? {cursor} : {});
        if (answer.error) return answer;
        const page: Loose = answer.result ?? {};
        if (Array.isArray(page.data)) data.push(...page.data);
        const next: unknown = page.nextCursor;
        // A cursor asked with before would only list its page again.
        cursor = typeof next === 'string' && next && !asked.has(next) ? next : undefined;
        if (cursor) asked.add(cursor);
    } while (cursor);
    return {result: {data}};
}

/** An answer's result, or a rejection with what Codex said went wrong. */
function resultOf(answer: Answer, what: string): Loose {
    if (answer.error) throw new Error(`Codex did not give ${what}: ${answer.error.message ?? 'it answered with an error'}`);
    return answer.result ?? {};
}

/** The models `model/list` answers with that Codex does not hide, each with the reasoning efforts it takes. */
export function readModels(result: Loose): AgentModel[] {
    const data: unknown[] = Array.isArray(result.data) ? result.data : [];
    return data.filter(isObject).flatMap((m): AgentModel[] => {
        const id = String(m.id ?? m.model ?? '');
        if (!id || m.hidden === true) return [];
        const levels: unknown[] = Array.isArray(m.supportedReasoningEfforts) ? m.supportedReasoningEfforts : [];
        return [{
            id,
            label: String(m.displayName || id),
            ...(typeof m.description === 'string' && m.description ? {description: m.description} : {}),
            efforts: levels.map((l) => (isObject(l) ? String(l.reasoningEffort ?? '') : String(l))).filter(Boolean),
        }];
    });
}

/** A limit's window in words: 300 minutes is "5 hours", 10080 "week". */
function windowName(minutes: unknown): string {
    const m = Number(minutes);
    if (!(m > 0)) return '';
    if (m === 10_080) return 'week';
    if (m % 1440 === 0) return m === 1440 ? 'day' : `${m / 1440} days`;
    if (m % 60 === 0) return m === 60 ? 'hour' : `${m / 60} hours`;
    return `${m} minutes`;
}

/** The limits `account/rateLimits/read` answers with: each one's primary and secondary window, as "<limit> · <window>". */
export function readUsage(result: Loose): UsageWindow[] {
    const byId = isObject(result.rateLimitsByLimitId) ? Object.values(result.rateLimitsByLimitId) : [];
    const limits = (byId.length > 0 ? byId : [result.rateLimits]).filter(isObject);
    return limits.flatMap((limit) => [limit.primary, limit.secondary].filter(isObject).map((window) => {
        const named = typeof limit.limitName === 'string' && limit.limitName ? limit.limitName : 'Codex';
        const span = windowName(window.windowDurationMins);
        const resetsAt = Number(window.resetsAt);
        return {
            label: span ? `${named} · ${span}` : named,
            percentUsed: Math.max(0, Math.min(100, Math.round(Number(window.usedPercent) || 0))),
            // Seconds since the epoch.
            resetsAt: resetsAt > 0 ? new Date(resetsAt * 1000).toISOString() : null,
        };
    }));
}

/**
 * Who `account/read` says is signed in, or null when no one is: with ChatGPT,
 * as who and on which plan, or with an API key, Amazon Bedrock or Google Cloud.
 */
export function signedInAs(result: Loose): string | null {
    const account: unknown = result.account;
    if (!isObject(account)) return null;
    switch (account.type) {
        case 'chatgpt': {
            const who = typeof account.email === 'string' && account.email ? `Signed in as ${account.email}` : 'Signed in with ChatGPT';
            return [who, typeof account.planType === 'string' ? account.planType : ''].filter(Boolean).join(' · ');
        }
        case 'apiKey':
            return 'Using an API key';
        case 'amazonBedrock':
            return 'Using Amazon Bedrock';
        case 'gcp':
            return 'Using Google Cloud';
        default:
            // A way of signing in newer than the harness: someone is, but how is not said.
            return 'Signed in';
    }
}

/** The version `codex --version` gives after its name: "codex-cli <version>". */
async function versionOf(exe: string, signal: AbortSignal): Promise<string | null> {
    const said: string[] = [];
    const exited = await runCommand(exe, ['--version'], {signal, onLine: (line) => said.push(line)});
    if (exited.code !== 0) return null;
    return said.join(' ').trim().replace(/^codex(-cli)?\s+/i, '') || null;
}

/** Its version, whether it is signed in, its plan's usage, and the models it lists on the way. */
export async function codexCheck(exe: string, {signal}: { signal: AbortSignal }): Promise<AgentCheck> {
    const version = versionOf(exe, signal).catch(() => null);
    try {
        const [account, limits, models] = await withAppServer(exe, signal, (server) => Promise.all([
            server.ask('account/read'),
            server.ask('account/rateLimits/read'),
            listModels(server),
        ]));
        const who = signedInAs(resultOf(account, 'its sign-in'));
        if (!who) return {
            version: await version,
            ready: false,
            detail: 'Not signed in. Run codex login in a terminal.',
            usage: []
        };
        // An API key has no plan limits to read.
        const usage = limits.error ? [] : readUsage(limits.result ?? {});
        if (!limits.error) noteUsage(limits.result ?? {});
        return {
            version: await version,
            ready: true,
            detail: who,
            usage,
            ...(models.error ? {} : {models: readModels(models.result ?? {})}),
        };
    } catch (e) {
        return {version: await version, ready: false, detail: unreachable(e, exe), usage: []};
    }
}

/** The models the account offers. Rejects, saying why, when Codex cannot list them. */
export async function codexModels(exe: string): Promise<AgentModel[]> {
    const answer = await withAppServer(exe, undefined, listModels).catch((e: unknown) => {
        throw new Error(unreachable(e, exe));
    });
    const models = readModels(resultOf(answer, 'its models'));
    if (models.length === 0) throw new Error('Codex listed no models.');
    return models;
}

/** The plan's usage as it stands, which also tells `codexHeldUntil` whether it is used up. */
export async function codexUsage(exe: string, signal?: AbortSignal): Promise<UsageWindow[]> {
    const answer = await withAppServer(exe, signal, (server) => server.ask('account/rateLimits/read')).catch((e: unknown) => {
        throw new Error(unreachable(e, exe));
    });
    const result = resultOf(answer, 'its usage');
    noteUsage(result);
    return readUsage(result);
}

/**
 * The Codex CLI, as the harness knows it. Its limit belongs to the account, so
 * it holds every model alike. Frozen, as every harness shares it: change it by
 * spreading it into a new definition.
 */
export const codexAgent: Readonly<AgentDefinition> = Object.freeze<AgentDefinition>({
    id: 'codex',
    name: AGENT_NAMES.codex,
    // Its standalone installer's folder, and the current version it keeps in CODEX_HOME, before ~/.local/bin.
    installPaths: ({home, env}) => process.platform === 'win32'
        ? [
            join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
            join(codexHome(env, home), 'packages', 'standalone', 'current', 'bin', 'codex.exe'),
        ]
        : [join(codexHome(env, home), 'packages', 'standalone', 'current', 'bin', 'codex')],
    notInstalled: CODEX_NOT_INSTALLED,
    check: codexCheck,
    models: codexModels,
    usage: (exe, {signal}) => codexUsage(exe, signal),
    heldUntil: codexHeldUntil,
    reader: codexStreamReader,
});
