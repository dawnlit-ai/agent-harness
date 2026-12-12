import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentCheck, AgentDefinition } from '../../agent.js';
import { type Exited, runCommand } from '../../system/command.js';
import { AGENT_NAMES, type AgentModel, type UsageWindow } from '../../types.js';
import { parseAgyModels } from './models.js';
import { agyHeldUntil, noteQuota, quotaUsage, readQuota } from './quota.js';
import { agyStreamReader } from './stream.js';

/**
 * The Antigravity CLI (`agy`), asked about itself: its models — Gemini, and the
 * Claude and GPT models beside it, each group on a quota of its own — whether it
 * is signed in, and how much of each quota is used.
 */

export const AGY_NOT_INSTALLED = 'Not installed: agy is neither where its installer puts it nor on the PATH.';

/** Long enough for `agy models` to ask Google over a slow connection. */
const LIST_TIMEOUT_MS = 60_000;

/** Long enough for a signed-in agy to answer each of a status check's questions. */
const STATUS_TIMEOUT_MS = 30_000;

/** Long enough for `/usage` to answer once agy is signed in; a signed-out agy waits a minute instead. */
const QUOTA_TIMEOUT_MS = 15_000;

/** What agy said went wrong: its last line, without the "Error:" in front. */
function complaint({code, stderr}: Exited): string {
    return stderr.trim().split('\n').at(-1)?.replace(/^Error:\s*/, '').trim() || `agy exited with ${code}.`;
}

/** Why agy could not be asked, from the error its start or its answer ended in. */
function unreachable(e: unknown, exe: string, timeoutMs: number): string {
    const error = e as NodeJS.ErrnoException;
    if (error.name === 'AbortError') return `agy did not answer within ${timeoutMs / 1000} seconds.`;
    if (error.code === 'ENOENT') return `Not found at ${exe}.`;
    return error.message;
}

/** The models agy offers, or what agy says is in the way — not signed in, say. */
async function askForModels(exe: string, signal: AbortSignal): Promise<AgentModel[]> {
    const lines: string[] = [];
    const exited = await runCommand(exe, ['models'], {signal, onLine: (line) => lines.push(line)});
    if (exited.code !== 0) throw new Error(complaint(exited));
    const models = parseAgyModels(lines.join('\n'));
    if (models.length === 0) throw new Error('agy listed no models.');
    return models;
}

/** The models agy offers. Rejects, saying why, when it cannot list them. */
export function agyModels(exe: string): Promise<AgentModel[]> {
    return askForModels(exe, AbortSignal.timeout(LIST_TIMEOUT_MS)).catch((e: unknown) => {
        throw new Error(unreachable(e, exe, LIST_TIMEOUT_MS));
    });
}

/**
 * agy's quota as it stands, which also tells `agyHeldUntil` which groups are
 * used up and until when. Ask it only of a signed-in agy: a signed-out one waits
 * a minute for a browser sign-in instead of answering.
 */
export async function agyUsage(exe: string, signal?: AbortSignal): Promise<UsageWindow[]> {
    const timeout = AbortSignal.timeout(QUOTA_TIMEOUT_MS);
    const lines: string[] = [];
    // Out of any folder of the user's, which agy would otherwise take for a project.
    const exited = await runCommand(exe, ['-p', '/usage', '--output-format', 'json'], {
        cwd: tmpdir(),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        onLine: (line) => lines.push(line),
    }).catch((e: unknown) => {
        throw new Error(unreachable(e, exe, QUOTA_TIMEOUT_MS));
    });
    if (exited.code !== 0) throw new Error(complaint(exited));
    const groups = readQuota(lines.join('\n'));
    noteQuota(groups);
    return quotaUsage(groups);
}

/** What `agy --version` says. */
async function askForVersion(exe: string, signal: AbortSignal): Promise<string | null> {
    const said: string[] = [];
    await runCommand(exe, ['--version'], {signal, onLine: (line) => said.push(line)});
    return said[0]?.trim() || null;
}

/** Its version, whether it is signed in, its quota, and the models it lists on the way. */
export async function agyCheck(exe: string): Promise<AgentCheck> {
    const timeout = AbortSignal.timeout(STATUS_TIMEOUT_MS);
    // All three at once, as each takes a second or two. Only a signed-in agy lists
    // its models, and the quota is asked before that is known, so a model list that
    // fails stops the quota too, rather than leaving agy waiting on a browser sign-in.
    const signedOut = new AbortController();
    const version = askForVersion(exe, timeout);
    const models = askForModels(exe, timeout);
    const usage = agyUsage(exe, AbortSignal.any([timeout, signedOut.signal])).catch((): UsageWindow[] => []);
    try {
        const [said, offered] = await Promise.all([version, models]);
        const count = `${offered.length} model${offered.length === 1 ? '' : 's'} on offer`;
        return {version: said, ready: true, detail: `Signed in · ${count}`, usage: await usage, models: offered};
    } catch (e) {
        signedOut.abort();
        return {
            version: await version.catch(() => null),
            ready: false,
            detail: unreachable(e, exe, STATUS_TIMEOUT_MS),
            usage: [],
        };
    }
}

/**
 * The Antigravity CLI, as the harness knows it. Its quota belongs to a group of
 * models, so a model is held only while its group's is used up. Frozen, as every
 * harness shares it: change it by spreading it into a new definition.
 */
export const agyAgent: Readonly<AgentDefinition> = Object.freeze<AgentDefinition>({
    id: 'agy',
    name: AGENT_NAMES.agy,
    // Its Windows installer's own folder, before ~/.local/bin.
    installPaths: ({home, env}) =>
        process.platform === 'win32' ? [join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'agy', 'bin', 'agy.exe')] : [],
    notInstalled: AGY_NOT_INSTALLED,
    check: agyCheck,
    models: agyModels,
    usage: (exe, {signal}) => agyUsage(exe, signal),
    heldUntil: agyHeldUntil,
    reader: agyStreamReader,
});
