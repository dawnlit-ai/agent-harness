import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { pathSpellings } from '../../system/spellings.js';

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

/** An Orchestrator's two models, each by agy's name for it at a level, as `agyRoleNames` lists them. */
export interface AgyOrchestratorRoles {
    /** Plans the work. */
    planner?: string;
    /** Carries the plan out. */
    executor?: string;
}

/**
 * The settings that pick an Orchestrator's planner and executor, to spread into
 * a run's `--settings` (agy's /model saves the same in its settings.json):
 * `{orchestrator: {planner, executor}}`, a role left empty left out. With
 * neither, nothing, so the pair saved in agy's /model applies.
 *
 * agy matches a role by the model's name with its level, "Gemini 4 Carbon
 * (High)", not by its id, and quietly uses its own choice for a name it cannot
 * match or a model it does not offer in that role. The same model and level for
 * both runs it as a single agent. Only an Orchestrator model reads it.
 */
export function agyOrchestrator(roles: AgyOrchestratorRoles): { orchestrator?: AgyOrchestratorRoles } {
    const planner = roles.planner?.trim();
    const executor = roles.executor?.trim();
    if (!planner && !executor) return {};
    return {orchestrator: {...(planner ? {planner} : {}), ...(executor ? {executor} : {})}};
}
