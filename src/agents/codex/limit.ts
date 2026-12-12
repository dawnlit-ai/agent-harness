import { isObject, type Loose } from '../../loose.js';

/**
 * Codex's usage limit belongs to the account: once its app server says a window
 * of it is used up, every model waits for it to come back. A run that stopped on
 * it says so in its error, which is read here too.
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
