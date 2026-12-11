import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Where the Codex CLI keeps its own files, and the `-c key=value` settings a
 * run of it takes on its command line, over its config.toml.
 */

/** Codex's own folder: its config.toml, auth.json, sessions. `CODEX_HOME` when set. */
export const codexHome = (env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string =>
    env.CODEX_HOME || join(home, '.codex');

/** The settings Codex reads on every run, unless `--ignore-user-config`. */
export const codexConfigFile = (env?: NodeJS.ProcessEnv, home?: string): string => join(codexHome(env, home), 'config.toml');

/** What a setting takes: TOML's strings, numbers and booleans. */
export type CodexConfigValue = string | number | boolean;

/**
 * The settings as `-c key=value` arguments, each value written as TOML, as
 * Codex reads it: `{approval_policy: 'never'}` gives `['-c', 'approval_policy="never"']`.
 * A dotted key reaches into a table: `mcp_servers.app.url`. `exec resume` takes
 * no `--sandbox`, so `sandbox_mode` set this way reaches every turn alike.
 */
export function codexConfig(settings: Record<string, CodexConfigValue>): string[] {
    return Object.entries(settings).flatMap(([key, value]) => {
        // A JSON string is a TOML basic string; a number or boolean is written alike in both.
        const toml = typeof value === 'string' ? JSON.stringify(value) : String(value);
        return ['-c', `${key}=${toml}`];
    });
}

/**
 * The Windows sandbox Codex is set up with in its config.toml (`[windows]
 * sandbox`, which the Codex app sets: `elevated` or `unelevated`). Null when it
 * sets none, or there is no config.toml.
 *
 * `codex exec` with no Windows sandbox refuses every shell command it would run
 * in one, so a run that ignores config.toml (`--ignore-user-config`) passes
 * this on, or `unelevated`, which needs no setup.
 */
export function codexWindowsSandbox(file: string = codexConfigFile()): string | null {
    let text: string;
    try {
        text = readFileSync(file, 'utf8');
    } catch {
        return null;
    }
    // Read loosely, a line at a time: the one setting, at the top level or in its table.
    let table = '';
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        const header = /^\[\s*([^\]]+?)\s*\]/.exec(line);
        if (header) {
            table = header[1] ?? '';
            continue;
        }
        const setting = /^([\w.-]+)\s*=\s*["']([^"']*)["']/.exec(line);
        if (!setting) continue;
        const key = table ? `${table}.${setting[1]}` : setting[1];
        if (key === 'windows.sandbox' && setting[2]) return setting[2];
    }
    return null;
}
