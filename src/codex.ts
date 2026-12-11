import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { AgentCheck, AgentDefinition } from './agent.js';
import { codexHome } from './codexConfig.js';
import { codexStreamReader } from './codexStream.js';
import { killTree, runCommand, spawnAgent } from './command.js';
import { isObject, type Loose } from './events.js';
import { AGENT_NAMES, type AgentModel, type UsageWindow } from './types.js';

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
        return String(createRequire(import.meta.url)('../package.json').version);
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

/**
 * Asks `codex app-server` each of `calls`, and stops it once all are answered:
 * an answer each, in order, which is an error when Codex answered with one.
 * Rejects when the server cannot start, exits first, or does not answer in time.
 */
export function askAppServer(exe: string, calls: {
    method: string;
    params?: Loose
}[], signal?: AbortSignal): Promise<Answer[]> {
    const timeout = AbortSignal.timeout(APP_SERVER_TIMEOUT_MS);
    const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
    return new Promise((resolve, reject) => {
        if (stop.aborted) {
            reject(new Error('Codex was not asked: the request was cancelled.'));
            return;
        }
        let child: ChildProcessWithoutNullStreams;
        try {
            // Out of any folder of the user's, which Codex would otherwise take for a project.
            child = spawnAgent(exe, ['app-server'], {cwd: homedir()});
        } catch (e) {
            reject(e);
            return;
        }
        const answers = new Map<number, Answer>();
        let stderr = '';
        let settled = false;
        const finish = (done: () => void): void => {
            if (settled) return;
            settled = true;
            stop.removeEventListener('abort', abort);
            killTree(child);
            done();
        };
        const abort = (): void => finish(() => reject(new Error(timeout.aborted
            ? `Codex did not answer within ${APP_SERVER_TIMEOUT_MS / 1000} seconds.`
            : 'Asking Codex was cancelled.')));
        stop.addEventListener('abort', abort, {once: true});

        createInterface({input: child.stdout}).on('line', (line) => {
            let message: unknown;
            try {
                message = JSON.parse(line);
            } catch {
                return;
            }
            // Answers carry their call's id; notifications carry none, and initialize's is 0.
            if (!isObject(message) || typeof message.id !== 'number' || message.id < 1 || message.id > calls.length) return;
            answers.set(message.id, {result: message.result, error: message.error});
            if (answers.size === calls.length) finish(() => resolve(calls.map((_, i) => answers.get(i + 1) ?? {})));
        });
        child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
        child.on('error', (e) => finish(() => reject(e)));
        child.on('close', (code) => finish(() => reject(new Error(lastLine(stderr) || `codex app-server exited with ${code}.`))));
        child.stdin.on('error', () => undefined);
        const lines = [
            {id: 0, method: 'initialize', params: {clientInfo: CLIENT}},
            {method: 'initialized'},
            ...calls.map((call, i) => ({id: i + 1, method: call.method, params: call.params ?? {}})),
        ];
        // stdin stays open: the server stops when it closes, perhaps before it has answered.
        child.stdin.write(lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
    });
}

/** An answer's result, or a rejection with what Codex said went wrong. */
function resultOf(answer: Answer | undefined, what: string): Loose {
    if (answer?.error) throw new Error(`Codex did not give ${what}: ${answer.error.message ?? 'it answered with an error'}`);
    return answer?.result ?? {};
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

/** When the account's own limit comes back, while one of its windows is used up. */
let heldUntil = 0;

/**
 * Notes from `account/rateLimits/read` whether the account's limit is used up
 * and until when, for `codexHeldUntil`. A limit of one model's (it has a name of
 * its own) holds only that model, so only the account's is noted.
 */
export function noteUsage(result: Loose): void {
    const limit: unknown = result.rateLimits;
    const windows = isObject(limit) ? [limit.primary, limit.secondary].filter(isObject) : [];
    const back = windows
        .filter((w) => Number(w.usedPercent) >= 100 && Number(w.resetsAt) > 0)
        .map((w) => Number(w.resetsAt) * 1000);
    heldUntil = back.length > 0 ? Math.max(...back) : 0;
}

/** When the account's limit comes back, or 0 when it has some left, as far as Codex last said. It holds every model alike. */
export function codexHeldUntil(): number {
    return heldUntil > Date.now() ? heldUntil : 0;
}

/** Who `account/read` says is signed in, or null when no one is. */
export function signedInAs(result: Loose): string | null {
    const account: unknown = result.account;
    if (!isObject(account)) return null;
    if (account.type === 'apiKey') return 'Using an API key';
    const who = typeof account.email === 'string' && account.email ? `Signed in as ${account.email}` : 'Signed in with ChatGPT';
    return [who, typeof account.planType === 'string' ? account.planType : ''].filter(Boolean).join(' · ');
}

/** What `codex --version` says, without its name: "codex-cli 0.177.0" is 0.177.0. */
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
        const [account, limits, models] = await askAppServer(exe, [
            {method: 'account/read'},
            {method: 'account/rateLimits/read'},
            {method: 'model/list'},
        ], signal);
        const who = signedInAs(resultOf(account, 'its sign-in'));
        if (!who) return {
            version: await version,
            ready: false,
            detail: 'Not signed in. Run codex login in a terminal.',
            usage: []
        };
        // An API key has no plan limits to read.
        const usage = limits?.error ? [] : readUsage(limits?.result ?? {});
        if (!limits?.error) noteUsage(limits?.result ?? {});
        return {
            version: await version,
            ready: true,
            detail: who,
            usage,
            ...(models?.error ? {} : {models: readModels(models?.result ?? {})}),
        };
    } catch (e) {
        return {version: await version, ready: false, detail: unreachable(e, exe), usage: []};
    }
}

/** The models the account offers. Rejects, saying why, when Codex cannot list them. */
export async function codexModels(exe: string): Promise<AgentModel[]> {
    const [answer] = await askAppServer(exe, [{method: 'model/list'}]).catch((e: unknown) => {
        throw new Error(unreachable(e, exe));
    });
    const models = readModels(resultOf(answer, 'its models'));
    if (models.length === 0) throw new Error('Codex listed no models.');
    return models;
}

/** The plan's usage as it stands, which also tells `codexHeldUntil` whether it is used up. */
export async function codexUsage(exe: string, signal?: AbortSignal): Promise<UsageWindow[]> {
    const [answer] = await askAppServer(exe, [{method: 'account/rateLimits/read'}], signal).catch((e: unknown) => {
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
