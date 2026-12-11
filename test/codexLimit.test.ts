// Codex's usage limit, as a run that stopped on it words it.
import assert from 'node:assert/strict';
import test from 'node:test';

import { codexUsageLimit } from '../dist/index.js';

/** 14:00 on this computer's clock, as Codex says a time alone on it. */
const now = new Date(2026, 11, 10, 14, 0, 0).getTime();
const at = (day: number, hour: number, minute: number): number => new Date(2026, 11, day, hour, minute).getTime();
const HIT = 'You’ve hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or';

test('codexUsageLimit: a time alone is later today, or tomorrow once it has passed', () => {
    assert.deepEqual(codexUsageLimit(`${HIT} try again at 3:04 PM.`, now), {until: at(10, 15, 4)});
    assert.deepEqual(codexUsageLimit(`${HIT} try again at 1:04 PM.`, now), {until: at(11, 13, 4)});
    assert.deepEqual(codexUsageLimit(`${HIT} try again at 9:30 am.`, now), {until: at(11, 9, 30)});
});

test('codexUsageLimit: a date with its time, and a while from now', () => {
    const credits = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or';
    assert.deepEqual(codexUsageLimit(`${credits} try again at Dec 12th, 2026 9:15 AM.`, now), {until: at(12, 9, 15)});
    assert.deepEqual(codexUsageLimit('You\'ve hit your usage limit. Try again in 2 hours 5 minutes.', now), {until: now + 125 * 60_000});
    assert.deepEqual(codexUsageLimit('Usage limit reached. Try again in 30s', now), {until: now + 30_000});
});

test('codexUsageLimit: a limit that does not say when, and what is no limit', () => {
    assert.deepEqual(codexUsageLimit(`${HIT} try again later.`, now), {until: null});
    assert.deepEqual(codexUsageLimit('Your workspace is out of credits. Add credits to continue.', now), {until: null});
    assert.equal(codexUsageLimit('The \'x\' model is not supported when using Codex with a ChatGPT account.', now), null);
    assert.equal(codexUsageLimit('stream disconnected before completion', now), null);
});
