// Codex asked about itself through its app server: sign-in, plan usage and models, against a stand-in.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';

import { readModels, readUsage, signedInAs } from '../dist/agents/codex/agent.js';
import { codexHeldUntil, noteUsage } from '../dist/agents/codex/limit.js';
import { CODEX_NOT_INSTALLED, codexAgent, createAgentHarness } from '../dist/index.js';
import { CODEX_ANSWERS, CODEX_RESETS_AT, fakeCodex, isWindows, tempDir } from './support.ts';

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

test('codexHeldUntil: while a window of the account\'s limit is used up, every model waits for it', () => {
    noteUsage(answer('account/rateLimits/read'));
    assert.equal(codexHeldUntil(), CODEX_RESETS_AT * 1000);
    assert.equal(codexAgent.heldUntil?.('gpt-6-luna'), CODEX_RESETS_AT * 1000);
    noteUsage({rateLimits: {primary: {usedPercent: 40, resetsAt: CODEX_RESETS_AT}}});
    assert.equal(codexHeldUntil(), 0);
});

test('signedInAs: who, and the plan; an API key; no one', () => {
    assert.equal(signedInAs(answer('account/read')), 'Signed in as someone@example.com · plus');
    assert.equal(signedInAs({account: {type: 'chatgpt'}}), 'Signed in with ChatGPT');
    assert.equal(signedInAs({account: {type: 'apiKey'}}), 'Using an API key');
    assert.equal(signedInAs({account: null, requiresOpenaiAuth: true}), null);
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
