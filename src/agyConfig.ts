import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { pathSpellings } from './spellings.js';

/**
 * Where agy keeps its own files, and the rules its permission settings take —
 * in its settings.json, or a run's own `--settings`. A rule names a kind of
 * action and what it covers: `command(*)`, `write_file(<path>)`, `mcp(<server>/<tool>)`.
 */

/** agy's own folder: its settings.json, `brain/` with each conversation's files, `mcp/`. */
export const agyHome = (home: string = homedir()): string => join(home, '.gemini', 'antigravity-cli');

/** The settings agy reads on every run, where each MCP tool a headless run calls needs a rule. */
export const agySettingsFile = (home?: string): string => join(agyHome(home), 'settings.json');

/** The rules agy's permission settings take, as `allow` and `deny` list them. */
export const agyRule = {
    /** Running shell commands: every one, or those matching `pattern`. */
    command: (pattern = '*'): string => `command(${pattern})`,

    /** Writing files: anywhere, or matching `pattern`. */
    writeFile: (pattern = '*'): string => `write_file(${pattern})`,

    /**
     * Writing anything in `folder`: one rule for each way it may be spelled, as
     * agy matches a rule against the path as the disk spells it.
     */
    writeIn: (folder: string): string[] =>
        pathSpellings(folder).map((path) => `write_file(${path.replace(/[\\/]+$/, '')}${sep})`),

    /** Calling one MCP tool, its server named as agy names it. */
    mcp: (server: string, tool: string): string => `mcp(${server}/${tool})`,

    /** Reaching the web: reading a page, running one, and downloading from one. */
    web: (): string[] => ['read_url(*)', 'execute_url(*)', 'download_url(*)'],
};
