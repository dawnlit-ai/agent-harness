// Codex asked about itself through its app server: sign-in, plan usage and models, against a stand-in.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';

import { readModels, readUsage, signedInAs } from '../dist/agents/codex/agent.js';
import { codexHeldUntil, noteUsage } from '../dist/agents/codex/limit.js';
import { CODEX_NOT_INSTALLED, codexAgent, createAgentHarness } from '../dist/index.js';
import type { GetAccountRateLimitsResponse, GetAccountResponse, ModelListResponse } from './codexAppServer.ts';
import { CODEX_ANSWERS, CODEX_RESETS_AT, fakeCodex, isWindows, type PartOf, tempDir } from './support.ts';

const answer = (method: string): Record<string, unknown> => CODEX_ANSWERS[method] as Record<string, unknown>;

test('readModels: the models Codex does not hide, with the efforts each takes', () => {
    assert.deepEqual(readModels(answer('model/list')), [
        {
            id: 'gpt-6-sol',
            label: 'GPT-6-Sol',
            description: 'Frontier model for complex work.',
            efforts: ['low', 'medium', 'high']
        },
        {
            id: 'gpt-6-luna',
            label: 'GPT-6-Luna',
            description: 'Fast and affordable model for easier tasks.',
            efforts: ['low', 'medium']
        },
    ]);
    assert.deepEqual(readModels({}), []);
});

test('readUsage: each window of the account\'s limit, as used, and when it resets', () => {
    assert.deepEqual(readUsage(answer('account/rateLimits/read')), [
        {label: 'Codex · 5 hours', percentUsed: 12, resetsAt: new Date(1_799_000_000_000).toISOString()},
        {label: 'Codex · week', percentUsed: 100, resetsAt: new Date(CODEX_RESETS_AT * 1000).toISOString()},
    ]);
});

test('readUsage: a limit of its own is named, and one without a window or a reset says so', () => {
    const byId = {
        rateLimitsByLimitId: {
            codex: {limitName: null, primary: {usedPercent: 0, windowDurationMins: 43_200, resetsAt: 0}},
            other: {limitName: 'GPT-6-Sol', primary: {usedPercent: 50}},
        },
    };
    assert.deepEqual(readUsage(byId), [
        {label: 'Codex · 30 days', percentUsed: 0, resetsAt: null},
        {label: 'GPT-6-Sol', percentUsed: 50, resetsAt: null},
    ]);
});

/** An answer of `account/rateLimits/read`, checked against Codex's types. */
const limits = (answer: PartOf<GetAccountRateLimitsResponse>): PartOf<GetAccountRateLimitsResponse> => answer;
const usedUp = {usedPercent: 100, windowDurationMins: 10_080, resetsAt: CODEX_RESETS_AT};
const someLeft = {usedPercent: 40, windowDurationMins: 300, resetsAt: CODEX_RESETS_AT};
const FIFTEEN_MINUTES = 15 * 60_000;

test('codexHeldUntil: while Codex says the account\'s limit is used up, every model waits for its window to reset', () => {
    noteUsage(answer('account/rateLimits/read'));
    assert.equal(codexHeldUntil(), CODEX_RESETS_AT * 1000);
    assert.equal(codexAgent.heldUntil?.('gpt-6-luna'), CODEX_RESETS_AT * 1000);
    noteUsage(limits({ordinaryUsageAllowed: true, rateLimits: {primary: someLeft}}));
    assert.equal(codexHeldUntil(), 0);
});

test('codexHeldUntil: Codex allowing usage, or credits going on, holds nothing, whatever the windows show', () => {
    noteUsage(limits({ordinaryUsageAllowed: true, rateLimits: {secondary: usedUp}}));
    assert.equal(codexHeldUntil(), 0);
    const credits = {hasCredits: true, unlimited: false, balance: '12'};
    noteUsage(limits({ordinaryUsageAllowed: false, rateLimits: {secondary: usedUp, credits}}));
    assert.equal(codexHeldUntil(), 0);
});

test('codexHeldUntil: a limit Codex says is reached holds until its window resets or, with none used up, for 15 minutes', () => {
    const now = Date.now();
    noteUsage(limits({ordinaryUsageAllowed: false, rateLimits: {primary: someLeft}}), now);
    assert.equal(codexHeldUntil(), now + FIFTEEN_MINUTES);
    noteUsage(limits({rateLimits: {spendControlReached: true, secondary: usedUp}}), now);
    assert.equal(codexHeldUntil(), CODEX_RESETS_AT * 1000);
    // Reached outweighs allowed, as it does for Codex's own client.
    noteUsage(limits({
        ordinaryUsageAllowed: true,
        rateLimits: {rateLimitReachedType: 'workspace_member_credits_depleted'}
    }), now);
    assert.equal(codexHeldUntil(), now + FIFTEEN_MINUTES);
    noteUsage(limits({ordinaryUsageAllowed: true}));
});

test('codexHeldUntil: when Codex does not say, the windows do, but they do not lift a hold Codex said before its time', () => {
    // An older Codex, which leaves it out, and one that could not check the account.
    noteUsage({rateLimits: {primary: usedUp}});
    assert.equal(codexHeldUntil(), CODEX_RESETS_AT * 1000);
    noteUsage(limits({ordinaryUsageAllowed: null, rateLimits: {primary: someLeft}}));
    assert.equal(codexHeldUntil(), 0);

    noteUsage(limits({ordinaryUsageAllowed: false, rateLimits: {primary: usedUp}}));
    noteUsage(limits({ordinaryUsageAllowed: null, rateLimits: {primary: someLeft}}));
    assert.equal(codexHeldUntil(), CODEX_RESETS_AT * 1000);

    // Once its time has passed, the windows decide again.
    const earlier = Date.now() - 2 * FIFTEEN_MINUTES;
    noteUsage(limits({ordinaryUsageAllowed: false}), earlier);
    noteUsage(limits({ordinaryUsageAllowed: null, rateLimits: {primary: someLeft}}));
    assert.equal(codexHeldUntil(), 0);
});

test('signedInAs: who, and the plan; an API key; no one', () => {
    assert.equal(signedInAs(answer('account/read')), 'Signed in as someone@example.com · plus');
    assert.equal(signedInAs({account: {type: 'chatgpt'}}), 'Signed in with ChatGPT');
    assert.equal(signedInAs({account: {type: 'apiKey'}}), 'Using an API key');
    assert.equal(signedInAs({account: null, requiresOpenaiAuth: true}), null);
});

test('signedInAs: Amazon Bedrock and Google Cloud by name, and a way newer than the harness not taken for ChatGPT', () => {
    const bedrock = {
        account: {
            type: 'amazonBedrock',
            usesCodexManagedCredentials: true
        }
    } satisfies PartOf<GetAccountResponse>;
    assert.equal(signedInAs(bedrock), 'Using Amazon Bedrock');
    assert.equal(signedInAs({account: {type: 'gcp'}} satisfies PartOf<GetAccountResponse>), 'Using Google Cloud');
    assert.equal(signedInAs({account: {type: 'somewhereNewer', email: 'someone@example.com'}}), 'Signed in');
});

test('status: Codex\'s version, sign-in and plan usage, from its app server', async () => {
    const codex = fakeCodex(tempDir());
    const harness = createAgentHarness({executable: (id) => (id === 'codex' ? codex : undefined)});
    assert.deepEqual(await harness.status('codex'), {
        id: 'codex',
        name: 'Codex CLI',
        executable: codex,
        version: '9.9.9',
        ready: true,
        detail: 'Signed in as someone@example.com · plus',
        usage: readUsage(answer('account/rateLimits/read')),
    });
    assert.equal(harness.heldUntil('codex', 'gpt-6-sol'), CODEX_RESETS_AT * 1000);
});

test('models: the status check\'s list is reused, and asked again on refresh', async () => {
    const dir = tempDir();
    const codex = fakeCodex(dir);
    const harness = createAgentHarness({executable: () => codex});
    await harness.status('codex');
    // Asked again, the stand-in lists none: the list the check found is the one given.
    fakeCodex(dir, {answers: {...CODEX_ANSWERS, 'model/list': {data: []}}});
    assert.deepEqual((await harness.models('codex')).map((m) => m.id), ['gpt-6-sol', 'gpt-6-luna']);
    await assert.rejects(harness.models('codex', {refresh: true}), {message: 'Codex listed no models.'});
});

/** A page of `model/list`, a model by each id, ending in `nextCursor`. */
const page = (ids: string[], nextCursor: string | null) => ({
    data: ids.map((id) => ({id, displayName: id.toUpperCase(), hidden: false, supportedReasoningEfforts: []})),
    nextCursor,
}) satisfies PartOf<ModelListResponse>;

test('models: every page Codex lists them in, asked for on its own and by the status check', async () => {
    const codex = fakeCodex(tempDir(), {
        answers: {
            ...CODEX_ANSWERS,
            'model/list': page(['gpt-6-sol'], 'page-2'),
            'model/list page-2': page(['gpt-6-luna'], 'page-3'),
            'model/list page-3': page(['gpt-6-terra'], null),
        },
    });
    const all = ['gpt-6-sol', 'gpt-6-luna', 'gpt-6-terra'];
    assert.deepEqual((await createAgentHarness({executable: () => codex}).models('codex')).map((m) => m.id), all);
    const checked = createAgentHarness({executable: () => codex});
    assert.equal((await checked.status('codex')).ready, true);
    assert.deepEqual((await checked.models('codex')).map((m) => m.id), all);
});

test('models: a cursor Codex has given before is not asked with again, and a page it cannot give fails the list', async () => {
    const again = fakeCodex(tempDir(), {
        answers: {
            ...CODEX_ANSWERS,
            'model/list': page(['gpt-6-sol'], 'again'),
            'model/list again': page(['gpt-6-luna'], 'again'),
        },
    });
    assert.deepEqual((await createAgentHarness({executable: () => again}).models('codex')).map((m) => m.id), ['gpt-6-sol', 'gpt-6-luna']);

    const failing = fakeCodex(tempDir(), {answers: {...CODEX_ANSWERS, 'model/list': page(['gpt-6-sol'], 'gone')}});
    await assert.rejects(createAgentHarness({executable: () => failing}).models('codex'), {
        message: 'Codex did not give its models: unknown method model/list',
    });
});

test('usage: asked of Codex on its own', async () => {
    const codex = fakeCodex(tempDir());
    const harness = createAgentHarness({executable: () => codex});
    assert.deepEqual(await harness.usage('codex'), readUsage(answer('account/rateLimits/read')));
});

test('a Codex no one is signed in to says what to do', async () => {
    const codex = fakeCodex(tempDir(), {
        answers: {
            ...CODEX_ANSWERS,
            'account/read': {account: null, requiresOpenaiAuth: true}
        }
    });
    const status = await createAgentHarness({executable: () => codex}).status('codex');
    assert.equal(status.ready, false);
    assert.equal(status.version, '9.9.9');
    assert.equal(status.detail, 'Not signed in. Run codex login in a terminal.');
    assert.deepEqual(status.usage, []);
});

test('an API key has no plan limits: Codex answering them with an error leaves the usage empty', async () => {
    const codex = fakeCodex(tempDir(), {
        answers: {
            ...CODEX_ANSWERS,
            'account/read': {account: {type: 'apiKey'}},
            'account/rateLimits/read': {error: {code: -32600, message: 'ChatGPT authentication required'}},
        },
    });
    const status = await createAgentHarness({executable: () => codex}).status('codex');
    assert.equal(status.ready, true);
    assert.equal(status.detail, 'Using an API key');
    assert.deepEqual(status.usage, []);
});

test('a Codex that is not where the app says, or nowhere, is reported, not thrown', async () => {
    const missing = join(tempDir(), isWindows ? 'codex.exe' : 'codex');
    const status = await createAgentHarness({executable: () => missing}).status('codex');
    assert.equal(status.ready, false);
    assert.equal(status.detail, `Not found at ${missing}.`);

    const nowhere = {...codexAgent, installPaths: () => [], command: 'codex-not-installed-here'};
    const harness = createAgentHarness({agents: [nowhere]});
    assert.equal((await harness.status('codex')).detail, CODEX_NOT_INSTALLED);
    await assert.rejects(harness.models('codex'), {message: CODEX_NOT_INSTALLED});
});
