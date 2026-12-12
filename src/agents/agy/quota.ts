import type { UsageWindow } from '../../types.js';

/**
 * agy's quota. Each group of models — Gemini, and the Claude and GPT models
 * beside it — has one of its own, so a model is held only while its group's is
 * used up. Nothing here reaches Node.
 */

/** One group of models sharing a quota, as `agy -p /usage --output-format json` answers it. */
export interface QuotaGroup {
    /** "Gemini Models", "Claude and GPT models". */
    name?: string;
    /** "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B". */
    description?: string;
    /** `disabled` while another window is used up: "the 5-hour limit does not currently apply". */
    buckets?: { window?: string; remaining_fraction?: number; reset_time?: string; disabled?: boolean }[];
}

interface UsageAnswer {
    command?: { data?: { groups?: QuotaGroup[] } };
}

/** The quota groups in what `/usage` printed. */
export function readQuota(output: string): QuotaGroup[] {
    let answer: UsageAnswer;
    try {
        answer = JSON.parse(output) as UsageAnswer;
    } catch {
        throw new Error('agy answered /usage with something other than JSON.');
    }
    return answer.command?.data?.groups ?? [];
}

/** "Gemini Models" is "Gemini", as what is said of it says it is about models. */
const groupName = (group: QuotaGroup): string => (group.name ?? 'Models').replace(/\s+models$/i, '');

/**
 * A reset time agy gave, or null for none. A window nothing has been used from
 * yet has no reset, which agy gives as the epoch.
 */
function resetOf(at: string | undefined): string | null {
    const time = Date.parse(at ?? '');
    return Number.isNaN(time) || time <= 0 ? null : at!;
}

/** Under this much of a window left, the quota is used up. */
const USED_UP = 0.005;

/** The groups `/usage` last answered with, to tell which one a model draws on. */
let quotaGroups: QuotaGroup[] = [];

/** When each group's quota comes back, by its name, while it is used up. */
const quotaHeld = new Map<string, number>();

/** Notes which groups are used up, and until when, for `agyHeldUntil`. */
export function noteQuota(groups: QuotaGroup[]): void {
    quotaGroups = groups;
    for (const group of groups) {
        if (!group.name) continue;
        // The latest reset among the windows used up: the quota is back only once each is.
        const back = (group.buckets ?? [])
            .filter((b) => typeof b.remaining_fraction === 'number' && b.remaining_fraction < USED_UP)
            .map((b) => Date.parse(resetOf(b.reset_time) ?? ''))
            .filter((at) => !Number.isNaN(at));
        if (back.length > 0) quotaHeld.set(group.name, Math.max(...back));
        else quotaHeld.delete(group.name);
    }
}

/** The group whose name or models name the model's family: `gemini`, `claude`, `gpt`. */
function groupOf(groups: QuotaGroup[], model: string): QuotaGroup | undefined {
    const family = model.split('-')[0]?.toLowerCase();
    if (!family) return undefined;
    return groups.find((g) => `${g.name ?? ''} ${g.description ?? ''}`.toLowerCase().includes(family));
}

/** What the quota the model draws on is called — "Gemini", "Claude and GPT" — as agy last said. Null before it has said. */
export function agyQuotaGroup(model: string): string | null {
    const group = groupOf(quotaGroups, model);
    return group ? groupName(group) : null;
}

/** When the quota the model draws on comes back, or 0 when it has some left, as far as agy last said. */
export function agyHeldUntil(model: string): number {
    const group = groupOf(quotaGroups, model)?.name;
    const until = (group && quotaHeld.get(group)) || 0;
    return until > Date.now() ? until : 0;
}

/** agy's windows, the shorter first. */
const USAGE_WINDOWS: [string, string][] = [['5h', '5 hours'], ['weekly', 'week']];

/** Each group's quota, as used rather than remaining so it reads like Claude's. */
export function quotaUsage(groups: QuotaGroup[]): UsageWindow[] {
    return groups.flatMap((group) =>
        USAGE_WINDOWS.flatMap(([window, named]) =>
            (group.buckets ?? [])
                .filter((b) => b.window === window && !b.disabled && typeof b.remaining_fraction === 'number')
                .map((b) => ({
                    label: `${groupName(group)} · ${named}`,
                    percentUsed: Math.round((1 - (b.remaining_fraction ?? 1)) * 100),
                    resetsAt: resetOf(b.reset_time),
                })),
        ),
    );
}
