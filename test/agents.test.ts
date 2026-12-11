// An agent an app adds: found, checked, listed and read through the same calls as the built-in ones.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import {
    type AgentDefinition,
    type AgentModel,
    agyAgent,
    claudeAgent,
    claudeStreamReader,
    codexAgent,
    createAgentHarness,
} from '../dist/index.js';
import { isWindows, tempDir } from './support.ts';

/** A file where the agent's installer would put it, so the harness finds it there. */
function installedBinary(): string {
    const exe = join(tempDir(), isWindows ? 'my-agent.exe' : 'my-agent');
    writeFileSync(exe, '');
    return exe;
}

const MODELS: AgentModel[] = [{id: 'small', label: 'Small', efforts: []}];

/** An agent with only what it must have, installed where it says, counting what it is asked. */
function myAgent(more: Partial<AgentDefinition> = {}): AgentDefinition & { asked: { checks: number; models: number } } {
    const exe = installedBinary();
    const asked = {checks: 0, models: 0};
    return {
        id: 'my-agent',
        name: 'My Agent',
        installPaths: () => [exe],
        check: async () => {
            asked.checks++;
            return {version: '1.2.3', ready: true, detail: 'Signed in'};
        },
        ...more,
        asked,
    };
}

test('agents: the built-in ones first, then the app\'s, and one with a built-in\'s id takes its place', () => {
    assert.deepEqual(createAgentHarness().agents(), [
        {id: 'claude', name: 'Claude Code'},
        {id: 'agy', name: 'Antigravity CLI'},
        {id: 'codex', name: 'Codex CLI'},
    ]);
    const harness = createAgentHarness({agents: [myAgent(), {...claudeAgent, name: 'Claude (work)'}]});
    assert.deepEqual(harness.agents(), [
        {id: 'claude', name: 'Claude (work)'},
        {id: 'agy', name: 'Antigravity CLI'},
        {id: 'codex', name: 'Codex CLI'},
        {id: 'my-agent', name: 'My Agent'},
    ]);
});

test('the built-in definitions are frozen: changed in place, they throw, and spread, they change one harness', () => {
    for (const agent of [claudeAgent, agyAgent, codexAgent]) {
        assert.ok(Object.isFrozen(agent));
        assert.throws(() => {
            (agent as AgentDefinition).installPaths = () => [];
        }, TypeError);
    }
    const nowhere = {...claudeAgent, installPaths: () => [], command: 'claude-not-installed-here'};
    assert.equal(createAgentHarness({agents: [nowhere]}).detect('claude'), null);
    assert.equal(createAgentHarness().agents()[0]?.name, 'Claude Code');
    assert.equal(claudeAgent.installPaths, undefined);
});

test('status: an added agent\'s check, with which agent and where added by the harness', async () => {
    const agent = myAgent();
    const harness = createAgentHarness({agents: [agent]});
    const exe = harness.locate('my-agent');
    assert.ok(exe);
    assert.equal(harness.detect('my-agent'), exe);
    assert.deepEqual(await harness.status('my-agent'), {
        id: 'my-agent',
        name: 'My Agent',
        executable: exe,
        version: '1.2.3',
        ready: true,
        detail: 'Signed in',
        usage: [],
    });
    // A check under way is joined, as for every agent.
    const first = harness.status('my-agent');
    assert.equal(harness.status('my-agent'), first);
    await first;
    assert.equal(agent.asked.checks, 2);
});

test('status: a check that throws is shown as the detail, not thrown', async () => {
    const harness = createAgentHarness({
        agents: [myAgent({check: () => Promise.reject(new Error('It wants a newer Node'))})],
    });
    const status = await harness.status('my-agent');
    assert.equal(status.ready, false);
    assert.equal(status.detail, 'It wants a newer Node');
});

test('status: found nowhere, it says so, in the agent\'s own words when it gives them', async () => {
    const nowhere = myAgent({installPaths: () => [], command: 'my-agent-not-installed-here'});
    const harness = createAgentHarness({agents: [nowhere]});
    const said = 'My Agent is not installed: it is neither where its installer puts it nor on the PATH.';
    assert.equal((await harness.status('my-agent')).detail, said);
    await assert.rejects(harness.models('my-agent'), {message: said});
    await assert.rejects(harness.usage('my-agent'), {message: said});

    const worded = createAgentHarness({agents: [{...nowhere, notInstalled: 'Install My Agent first.'}]});
    assert.equal((await worded.status('my-agent')).detail, 'Install My Agent first.');
});

test('status: finding the agent throwing is shown as the detail, not thrown', async () => {
    const harness = createAgentHarness({
        agents: [myAgent({
            installPaths: () => {
                throw new Error('MY_AGENT_HOME is not set');
            },
        })],
    });
    const status = await harness.status('my-agent');
    assert.equal(status.ready, false);
    assert.equal(status.detail, 'MY_AGENT_HOME is not set');
    assert.equal((await harness.test('my-agent', '')).detail, 'MY_AGENT_HOME is not set');
});

test('status: a check not settled within a minute says so, and is told to stop', async (t) => {
    t.mock.timers.enable({apis: ['setTimeout']});
    let told: AbortSignal | undefined;
    const harness = createAgentHarness({
        agents: [myAgent({
            check: (_exe, {signal}) => {
                told = signal;
                return new Promise(() => {
                });
            },
        })],
    });
    const asked = harness.status('my-agent');
    assert.equal(harness.status('my-agent'), asked);
    t.mock.timers.tick(60_000);
    const status = await asked;
    assert.equal(status.ready, false);
    assert.equal(status.detail, 'My Agent did not answer within 60 seconds.');
    assert.equal(told?.aborted, true);
    assert.notEqual(harness.status('my-agent'), asked);
});

test('models: reused for ten minutes, asked again on refresh, and the check\'s list kept as if asked', async () => {
    let lists = 0;
    const listed = myAgent({
        models: async () => {
            lists++;
            return MODELS;
        },
    });
    const harness = createAgentHarness({agents: [listed]});
    assert.deepEqual(await harness.models('my-agent'), MODELS);
    await harness.models('my-agent');
    assert.equal(lists, 1);
    await harness.models('my-agent', {refresh: true});
    assert.equal(lists, 2);

    const checked = myAgent({
        check: async () => ({version: '1.2.3', ready: true, detail: 'Signed in', models: MODELS}),
        models: () => Promise.reject(new Error('asked when it should not be')),
    });
    const fromCheck = createAgentHarness({agents: [checked]});
    await fromCheck.status('my-agent');
    assert.deepEqual(await fromCheck.models('my-agent'), MODELS);

    const onlyChecked = createAgentHarness({agents: [myAgent({check: checked.check})]});
    assert.deepEqual(await onlyChecked.models('my-agent'), []);
    await onlyChecked.status('my-agent');
    assert.deepEqual(await onlyChecked.models('my-agent'), MODELS);
    assert.deepEqual(await onlyChecked.models('my-agent', {refresh: true}), MODELS);
});

test('models: a definition\'s list that is not a promise, as plain JavaScript can give, is still a list', async () => {
    const plain = myAgent({models: (() => MODELS) as unknown as AgentDefinition['models']});
    const harness = createAgentHarness({agents: [plain]});
    assert.deepEqual(await harness.models('my-agent'), MODELS);
    assert.deepEqual(await harness.models('my-agent'), MODELS);
});

test('an added agent without models, usage, a limit or a reader', async () => {
    const harness = createAgentHarness({agents: [myAgent()]});
    assert.deepEqual(await harness.models('my-agent'), []);
    assert.deepEqual(await harness.usage('my-agent'), []);
    assert.equal(harness.heldUntil('my-agent', 'small'), 0);
    assert.throws(() => harness.reader('my-agent'), /My Agent has no reader/);
});

test('usage, heldUntil and reader: what the definition gives', async () => {
    const harness = createAgentHarness({
        agents: [myAgent({
            usage: async (_exe, {signal}) => [{
                label: signal ? 'asked with a signal' : 'week',
                percentUsed: 40,
                resetsAt: null
            }],
            heldUntil: (model) => (model === 'small' ? 42 : 0),
            reader: claudeStreamReader,
        })],
    });
    assert.deepEqual(await harness.usage('my-agent'), [{label: 'week', percentUsed: 40, resetsAt: null}]);
    assert.equal((await harness.usage('my-agent', {signal: new AbortController().signal}))[0]?.label, 'asked with a signal');
    assert.equal(harness.heldUntil('my-agent', 'small'), 42);
    const reader = harness.reader('my-agent');
    assert.notEqual(harness.reader('my-agent'), reader);
    assert.deepEqual(reader.read({type: 'assistant', message: {id: 'm', content: [{type: 'text', text: 'Hi'}]}}), [
        {type: 'text', id: 'm', text: 'Hi'},
    ]);
});

test('an agent written as a class is asked through its own methods, which keep their this', async () => {
    const exe = installedBinary();

    class ClassAgent implements AgentDefinition {
        id = 'class-agent';
        name = 'Class Agent';
        private readonly offered = MODELS;
        private readonly week = 40;

        installPaths() {
            return [exe];
        }

        async check() {
            return {version: null, ready: this.offered.length > 0, detail: 'Signed in'};
        }

        async models() {
            return this.offered;
        }

        async usage() {
            return [{label: 'week', percentUsed: this.week, resetsAt: null}];
        }

        heldUntil() {
            return this.week;
        }
    }

    const harness = createAgentHarness({agents: [new ClassAgent()]});
    assert.equal(harness.locate('class-agent'), exe);
    assert.equal((await harness.status('class-agent')).ready, true);
    assert.deepEqual(await harness.models('class-agent'), MODELS);
    assert.equal((await harness.usage('class-agent'))[0]?.percentUsed, 40);
    assert.equal(harness.heldUntil('class-agent', 'small'), 40);
});

test('the app\'s path wins over where an added agent is installed, but detect ignores it', () => {
    const agent = myAgent();
    const installed = createAgentHarness({agents: [agent]}).locate('my-agent');
    const harness = createAgentHarness({agents: [agent], executable: () => '/opt/my-agent'});
    assert.equal(harness.locate('my-agent'), '/opt/my-agent');
    assert.equal(harness.detect('my-agent'), installed);
});

test('the built-in agents read their runs through the harness', () => {
    const harness = createAgentHarness();
    const line = JSON.stringify({
        event: 'step_update',
        step_update: {step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'Hi'}
    });
    assert.deepEqual(harness.reader('agy').read(line), [{type: 'text', id: '1', text: 'Hi'}]);
    assert.deepEqual(harness.reader('claude').read({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'ok',
        session_id: 's'
    }), [
        {type: 'result', result: {ok: true, status: 'success', sessionId: 's', response: 'ok', denied: []}},
    ]);
});
