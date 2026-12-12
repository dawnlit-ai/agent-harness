import type { AgentStreamReader } from './events.js';
import type { AgentId, AgentModel, UsageWindow } from './types.js';

/**
 * One agent CLI, as the harness is taught it: how to find it, ask how it
 * stands, list its models and usage, and read its runs. Claude Code, agy and
 * Codex are written as these, and an app adds its own beside them the same way,
 * so every agent is found, checked and read through the same calls and events.
 *
 * Only `id`, `name` and `check` are needed. The harness does what every agent
 * shares: looking where the app's settings say and else where it is installed,
 * the status of one found nowhere, a check that throws, joining a check under
 * way, and keeping the model list for ten minutes.
 */
export interface AgentDefinition {
    /** What the app calls it by: `claude`, `agy`, `codex`. */
    id: AgentId;

    /** What its status names it: "Claude Code". */
    name: string;

    /** Its name on the PATH and in the folders installers use, without `.exe`. Absent, its `id`. */
    command?: string;
    /** What its status says, and what asking it rejects with, when it is found nowhere. Absent, that it is not installed. */
    notInstalled?: string;

    /**
     * Where its own installer puts it, looked at before the folders most
     * installers use (`~/.local/bin`, and on macOS and Linux Homebrew's and
     * `/usr/local/bin`) and the PATH: an app opened from the Finder or the Dock
     * has no shell PATH to find it by.
     */
    installPaths?(where: { home: string; env: NodeJS.ProcessEnv }): string[];

    /**
     * How the binary at `exe` stands: its version, whether a run can start, and
     * what its plan has used. A rejection is shown as the status's detail. One
     * not settled within a minute is shown as not answering, and `signal` is
     * aborted so it can stop what it started.
     */
    check(exe: string, options: { signal: AbortSignal }): Promise<AgentCheck>;

    /**
     * The models it offers, asked of it now. Rejects, saying why, when it cannot
     * list them. Absent, it offers those its check lists, if any.
     */
    models?(exe: string): Promise<AgentModel[]>;

    /** How much of its plan is used, asked of it now. Absent, it reports none. */
    usage?(exe: string, options: { signal?: AbortSignal }): Promise<UsageWindow[]>;

    /** When the limit `model` draws on lifts, as far as it last said, or 0. Absent, nothing is ever held. */
    heldUntil?(model: string): number;

    /** A reader for one run's output, made for each run. Absent, the app reads its runs itself. */
    reader?(): AgentStreamReader;
}

/** How an agent stands, as its definition's `check` finds it. The harness adds which agent and where. */
export interface AgentCheck {
    /** What it says its version is. Null when it did not say. */
    version: string | null;
    /** Signed in, or otherwise able to start a run. */
    ready: boolean;
    /** Who it is signed in as, or what is in the way. */
    detail: string;
    /** Its plan's limits. Absent, none. */
    usage?: UsageWindow[];
    /** The models it offers, when the check listed them on the way: kept as if `models` had asked. */
    models?: AgentModel[];
}
