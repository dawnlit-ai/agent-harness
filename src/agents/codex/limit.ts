import { isObject, type Loose } from '../../loose.js';

/**
 * Codex's usage limit belongs to the account: once its app server says it is
 * used up, every model waits for it to come back. A run that stopped on it says
 * so in its error, which is read here too.
 */

/**
 * How a run that stopped on the limit words it: "You've hit your usage limit.
 * Upgrade to Plus … or try again at 3:04 PM.", "… try again later.", "Usage
 * limit reached. …", or a workspace out of credits or over its spend cap.
 * Claude Code says "usage limit" too: read an error by the rules of the agent
 * that gave it.
 */
const LIMIT = /\bhit your usage limit\b|\breached your usage limit\b|\busage limit reached\b|\bout of credits\b|\bspend cap\b/i;

/** "try again at 3:04 PM", "try again at Dec 11th, 2026 3:04 PM". */
const AT = /\btry again at\s+([^.\n]+)/i;

/** "try again in 2 hours 5 minutes", "try again in 30s". */
const IN = /\btry again in\s+((?:\d+(?:\.\d+)?\s*[a-z]+[\s,]*(?:and\s+)?)+)/i;

const UNITS: [RegExp, number][] = [
    [/^d(ays?)?$/, 86_400_000],
    [/^h((ou)?rs?)?$/, 3_600_000],
    [/^m(in(ute)?s?)?$/, 60_000],
    [/^s(ec(ond)?s?)?$/, 1000],
];

export interface CodexUsageLimit {
    /** Epoch ms when Codex said to try again. Null when it did not say. */
    until: number | null;
}

/** The usage limit an error from Codex reports, said at `now`, or null when it is some other failure. */
export function codexUsageLimit(error: string, now: number = Date.now()): CodexUsageLimit | null {
    if (!LIMIT.test(error)) return null;
    return {until: tryAgainIn(error, now) ?? tryAgainAt(error, now)};
}

function tryAgainIn(error: string, now: number): number | null {
    const said = IN.exec(error)?.[1];
    if (!said) return null;
    let ms = 0;
    for (const [, n, unit] of said.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/gi)) {
        const per = UNITS.find(([named]) => named.test((unit ?? '').toLowerCase()))?.[1];
        if (per) ms += Number(n) * per;
    }
    return ms > 0 ? now + ms : null;
}

function tryAgainAt(error: string, now: number): number | null {
    const said = AT.exec(error)?.[1]?.trim();
    if (!said) return null;
    // A time alone is this computer's, today, or tomorrow once it has passed.
    const time = /^(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?$/i.exec(said);
    if (time) {
        let hour = Number(time[1]) % 24;
        if (time[3]) hour = (hour % 12) + (/^p/i.test(time[3]) ? 12 : 0);
        const at = new Date(now);
        at.setHours(hour, Number(time[2]), 0, 0);
        if (at.getTime() <= now) at.setDate(at.getDate() + 1);
        return at.getTime();
    }
    // "Dec 11th, 2026 3:04 PM": without the ordinal, a date Date reads.
    const at = Date.parse(said.replace(/(\d+)(st|nd|rd|th)\b/gi, '$1'));
    return Number.isNaN(at) ? null : at;
}

/** When Codex says the limit is used up but not when it comes back: long enough not to hammer it, short enough to notice it lifting. */
const FALLBACK_MS = 15 * 60_000;

/** When the account's own limit comes back, while it is used up. */
let heldUntil = 0;
/** Whether Codex itself said it was, which its windows do not undo before then. */
let saidHeld = false;

/**
 * What Codex itself says of the account's ordinary usage, as its own client
 * reads it: held when the limit or a spend cap is reached, or when usage is not
 * allowed and there are no credits to go on with; free when it is allowed, or
 * credits go on. Null when it does not say: an older Codex leaves it out, and
 * one that could not check the account answers null.
 */
function codexSays(result: Loose, limit: Loose): 'held' | 'free' | null {
    const reached = limit.spendControlReached === true || (typeof limit.rateLimitReachedType === 'string' && limit.rateLimitReachedType !== '');
    if (reached) return 'held';
    const allowed: unknown = result.ordinaryUsageAllowed;
    if (typeof allowed !== 'boolean') return null;
    const credits = isObject(limit.credits) && (limit.credits.unlimited === true || limit.credits.hasCredits === true);
    return allowed || credits ? 'free' : 'held';
}

/**
 * Notes from `account/rateLimits/read`, answered at `now`, whether the account's
 * limit is used up and until when, for `codexHeldUntil`. What Codex says of it
 * decides; when it says nothing, its windows do: used up until the last of
 * those at 100% resets. A limit of one model's (it has a name of its own) holds
 * only that model, so only the account's is noted.
 */
export function noteUsage(result: Loose, now: number = Date.now()): void {
    const limit: Loose = isObject(result.rateLimits) ? result.rateLimits : {};
    const back = Math.max(0, ...[limit.primary, limit.secondary]
        .filter(isObject)
        .filter((w) => Number(w.usedPercent) >= 100 && Number(w.resetsAt) > 0)
        .map((w) => Number(w.resetsAt) * 1000));
    const said = codexSays(result, limit);
    if (said === 'free') {
        heldUntil = 0;
        saidHeld = false;
    } else if (said === 'held') {
        heldUntil = back > now ? back : now + FALLBACK_MS;
        saidHeld = true;
    } else {
        // A window back under 100% does not prove the limit has come back, so one Codex said is kept to its time.
        const kept = saidHeld && heldUntil > now ? heldUntil : 0;
        heldUntil = Math.max(back, kept);
        saidHeld = kept > 0;
    }
}

/** When the account's limit comes back, or 0 when it has some left, as far as Codex last said. It holds every model alike. */
export function codexHeldUntil(): number {
    return heldUntil > Date.now() ? heldUntil : 0;
}
