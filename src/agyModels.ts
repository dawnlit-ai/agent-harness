import type { AgentModel } from './types.js';

/**
 * agy's model ids, read and chosen between. Nothing here reaches Node, so a
 * renderer can use it as well.
 */

/** The levels `agy --effort` takes, lowest first. */
export const AGY_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

const LEVELS: readonly string[] = AGY_LEVELS;

/** `agy models` lists a leveled model once per level, as `<id>-<level>`. */
const LEVEL_SUFFIX = new RegExp(`^(.+)-(${AGY_LEVELS.join('|')})$`, 'i');

/** "Gemini 4 Argon (High)" and "Claude Sonnet 5.5 (High)" name the level too. */
const LEVEL_IN_NAME = /\s*\([^)]*\)\s*$/;

/** agy's coordinating models take no level, whatever their id ends with. */
const COORDINATOR = /orchestrator|coordinator/i;

/**
 * An Orchestrator, as `Orchestrator (Carbon)` is: one model plans and hands the
 * plan to another to carry out, the two set by `agyOrchestrator`. It takes no
 * level, whatever its id ends with.
 */
export function isAgyOrchestrator(id: string): boolean {
    return COORDINATOR.test(id);
}

/** A model id as `agy models` lists it, split into the model and the level it names, if any. */
export function splitAgyModelId(id: string): { model: string; effort?: string } {
    const trimmed = id.trim();
    const m = LEVEL_SUFFIX.exec(trimmed);
    return m ? {model: m[1]!, effort: m[2]!.toLowerCase()} : {model: trimmed};
}

/**
 * The models in what `agy models` prints: one line per model and level, as
 * `<id>\t<name>`. Each model comes back once, its levels as its efforts and its
 * name at each as `levelNames`. A line with no name is agy talking, as
 * "Fetching available models..." is.
 */
export function parseAgyModels(output: string): AgentModel[] {
    const models = new Map<string, { label: string; efforts: string[]; names: Record<string, string> }>();
    for (const line of output.split(/\r?\n/)) {
        const [rawId = '', rawName = ''] = line.split('\t');
        const id = rawId.trim();
        const name = rawName.trim();
        if (!id || !name) continue;
        const {model, effort} = splitAgyModelId(id);
        const entry = models.get(model) ?? {
            label: (effort ? name.replace(LEVEL_IN_NAME, '') : name).trim() || model,
            efforts: [],
            names: {},
        };
        if (effort && !entry.efforts.includes(effort)) {
            entry.efforts.push(effort);
            entry.names[effort] = name;
        }
        models.set(model, entry);
    }
    return [...models].map(([id, {label, efforts, names}]) => ({
        id,
        label,
        efforts: efforts.toSorted((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b)),
        // agy refuses a model listed by level unless the run names one.
        effortRequired: efforts.length > 0,
        ...(efforts.length > 0 ? {levelNames: names} : {}),
    }));
}

/**
 * agy's models as a picker offers them, its Orchestrators as one entry,
 * "Orchestrator", in the place agy lists the first: as agy's /model shows them.
 * `Orchestrator (Neon)`, `(Carbon)` and `(Argon)` plan with the planner set by
 * `agyOrchestrator`, or agy's default one when none is, whichever is started
 * (agy 1.5.21), so which one runs does not matter. The entry's id is `chosen`
 * when that is one of them, so a stored choice stays chosen, else the first agy
 * lists.
 */
export function agyModelChoices(models: readonly AgentModel[], chosen = ''): AgentModel[] {
    const orchestrators = models.filter((m) => isAgyOrchestrator(m.id));
    const first = orchestrators[0];
    if (!first) return [...models];
    const id = orchestrators.find((m) => m.id === chosen.trim())?.id ?? first.id;
    return models.flatMap((m) => {
        if (m === first) return [{id, label: 'Orchestrator', efforts: [], effortRequired: false}];
        return isAgyOrchestrator(m.id) ? [] : [m];
    });
}

/**
 * What an Orchestrator's planner or executor can be set to (see
 * `agyOrchestrator`): each model agy lists, the Orchestrators aside, at each of
 * its levels, by the name agy gives it there, "Gemini 4 Carbon (High)". agy
 * matches a role by that name, not by the model's id. A model agy lists with no
 * level goes by its label.
 */
export function agyRoleNames(models: readonly AgentModel[]): string[] {
    return models
        .filter((m) => !isAgyOrchestrator(m.id))
        .flatMap((m) =>
            m.efforts.length > 0
                ? m.efforts.flatMap((e) => {
                    const name = m.levelNames?.[e];
                    return name ? [name] : [];
                })
                : [m.label],
        );
}

/**
 * The level agy's /model gives an Orchestrator role on a model, when none is
 * chosen that it takes: high, or else its highest.
 */
function roleLevel(model: AgentModel): string {
    return model.efforts.includes('high') ? 'high' : (model.efforts.at(-1) ?? '');
}

/**
 * The name an Orchestrator role is set to for a model at a level, as
 * `agyRoleNames` lists it: an effort the model does not take, or none, gives the
 * level agy's /model would (high, or else the model's highest). Empty for a model
 * agy does not list, or an Orchestrator.
 */
export function agyRoleName(models: readonly AgentModel[], modelId: string, effort = ''): string {
    const model = models.find((m) => m.id === modelId.trim());
    if (!model || isAgyOrchestrator(model.id)) return '';
    if (model.efforts.length === 0) return model.label;
    const e = effort.trim().toLowerCase();
    return model.levelNames?.[model.efforts.includes(e) ? e : roleLevel(model)] ?? '';
}

/**
 * An Orchestrator role's name split back into the model and level it names, to
 * choose the two apart. Undefined for a name no model agy lists goes by.
 */
export function splitAgyRoleName(models: readonly AgentModel[], name: string): AgyChoice | undefined {
    const n = name.trim();
    if (!n) return undefined;
    for (const model of models) {
        if (isAgyOrchestrator(model.id)) continue;
        if (model.efforts.length === 0) {
            if (model.label === n) return {model: model.id, effort: ''};
            continue;
        }
        const effort = model.efforts.find((e) => model.levelNames?.[e] === n);
        if (effort) return {model: model.id, effort};
    }
    return undefined;
}

/** What `agy --model` and `--effort` are given. Empty leaves it to agy. */
export interface AgyChoice {
    model: string;
    effort: string;
}

/** The level a model that must be given one is run at when the choice names none it takes. */
function defaultLevel(model: AgentModel): string {
    return model.efforts.includes('medium') ? 'medium' : (model.efforts[0] ?? '');
}

/** The first of `wanted` the model takes; else its default level when it needs one; else none. */
function levelFor(model: AgentModel, ...wanted: string[]): string {
    const taken = wanted.find((w) => w && model.efforts.includes(w));
    if (taken) return taken;
    return model.effortRequired ? defaultLevel(model) : '';
}

/**
 * A stored (model, effort) choice as `agy --model` and `--effort` take it,
 * against the models agy lists: an id stored with its level, as
 * `<id>-<level>`, is split into the two, and an effort the model does not take
 * is dropped rather than handed to agy to refuse. A model that must be given a
 * level and was chosen without one it takes runs at `medium`, or at its only one.
 * With no models to go by, the choice goes as it is.
 */
export function resolveAgyChoice(model: string, effort: string, models: readonly AgentModel[]): AgyChoice {
    const m = model.trim();
    const e = effort.trim().toLowerCase();
    if (!m) {
        // agy's own default model: an effort is kept if any model takes it.
        const valid = models.length > 0 ? models.some((x) => x.efforts.includes(e)) : LEVELS.includes(e) && e !== 'max';
        return {model: '', effort: valid ? e : ''};
    }
    const direct = models.find((x) => x.id === m);
    if (direct) return {model: direct.id, effort: levelFor(direct, e)};
    const split = splitAgyModelId(m);
    if (split.effort) {
        const base = models.find((x) => x.id === split.model);
        // The level the id was stored with gives way to one chosen beside it.
        if (base) return {model: base.id, effort: levelFor(base, e, split.effort)};
        return {model: m, effort: ''};
    }
    if (isAgyOrchestrator(m)) return {model: m, effort: ''};
    return {model: m, effort: e};
}
