// Reading what a run of Codex prints with `codex exec --json`.
import assert from 'node:assert/strict';
import test from 'node:test';

import { type AgentEvent, codexStreamReader } from '../dist/index.js';

const line = (event: unknown): string => JSON.stringify(event);
const item = (type: 'item.started' | 'item.updated' | 'item.completed', it: Record<string, unknown>): string => line({
    type,
    item: it
});

/** Every event the lines hold, read in order by one reader, without the result's duration. */
function readAll(lines: string[]): AgentEvent[] {
    const reader = codexStreamReader();
    return lines.flatMap((l) => reader.read(l)).map((e) => {
        if (e.type !== 'result') return e;
        const {durationMs: _durationMs, ...result} = e.result;
        return {...e, result};
    });
}

const USAGE = {input_tokens: 70_740, cached_input_tokens: 57_728, output_tokens: 386, reasoning_output_tokens: 0};

const command = (status: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'item_1',
    type: 'command_execution',
    command: '"C:\\\\WINDOWS\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command "type C:\\\\work\\\\log.txt"',
    aggregated_output: '',
    exit_code: null,
    status,
    ...more,
});

const mcp = (status: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'item_2',
    type: 'mcp_tool_call',
    server: 'app',
    tool: 'record_findings',
    arguments: {cause: 'test'},
    result: null,
    error: null,
    status,
    ...more,
});

test('codexStreamReader: a turn with a command, an MCP tool call and replies, as Codex prints it', () => {
    const reader = codexStreamReader();
    const events = [
        line({type: 'thread.started', thread_id: 'thread-1'}),
        line({type: 'turn.started'}),
        item('item.completed', {
            id: 'item_0',
            type: 'agent_message',
            text: 'I will read the log.',
            phase: 'commentary'
        }),
        item('item.started', command('in_progress')),
        item('item.completed', command('completed', {aggregated_output: 'line1 MOC002301\r\n', exit_code: 0})),
        item('item.started', mcp('in_progress')),
        item('item.completed', mcp('completed', {
            result: {
                content: [{type: 'text', text: 'Saved: test'}],
                structured_content: null
            }
        })),
        item('item.completed', {id: 'item_3', type: 'agent_message', text: 'Recorded.', phase: 'final_answer'}),
        line({type: 'turn.completed', usage: USAGE}),
    ].flatMap((l) => reader.read(l));
    assert.equal(reader.sessionId, 'thread-1');
    const shell = {id: 'item_1', name: 'shell', input: {command: command('').command}};
    const tool = {
        id: 'item_2',
        name: 'record_findings',
        input: {cause: 'test'},
        mcp: {server: 'app', tool: 'record_findings', args: {cause: 'test'}}
    };
    const last = events.at(-1);
    assert.ok(last?.type === 'result' && last.result.durationMs !== undefined);
    assert.deepEqual(events.slice(0, -1), [
        {type: 'init', sessionId: 'thread-1'},
        {type: 'text', id: 'item_0', text: 'I will read the log.'},
        {type: 'tool-call', call: shell},
        {type: 'tool-result', call: shell, output: 'line1 MOC002301\r\n', isError: false},
        {type: 'tool-call', call: tool},
        {type: 'tool-result', call: tool, output: 'Saved: test', isError: false},
        {type: 'text', id: 'item_3', text: 'Recorded.'},
    ]);
    assert.deepEqual({...last.result, durationMs: 0}, {
        ok: true,
        status: 'success',
        sessionId: 'thread-1',
        response: 'Recorded.',
        durationMs: 0,
        usage: USAGE,
        denied: [],
    });
});

test('codexStreamReader: what the sandbox or the approval policy refused is an error, with what it said', () => {
    const events = readAll([
        item('item.completed', command('failed')),
        item('item.completed', mcp('failed', {error: {message: 'MCP tool call requires approval, but approval policy is never'}})),
        item('item.completed', command('completed', {id: 'item_4', aggregated_output: '', exit_code: 1})),
    ]);
    assert.deepEqual(events.filter((e) => e.type === 'tool-result').map((e) => [e.output, e.isError]), [
        ['The command was refused or did not start.', true],
        ['MCP tool call requires approval, but approval policy is never', true],
        ['Exit code 1', true],
    ]);
    // A call only reported completed is given as a call first.
    assert.deepEqual(events.map((e) => e.type), ['tool-call', 'tool-result', 'tool-call', 'tool-result', 'tool-call', 'tool-result']);
});

test('codexStreamReader: file changes, web searches, to-do lists and reasoning', () => {
    const changes = [{path: 'C:\\work\\notes.txt', kind: 'add'}];
    const todo = (completed: boolean): Record<string, unknown> => ({
        id: 'item_7',
        type: 'todo_list',
        items: [{text: 'Read the log', completed}, {text: 'Write the report', completed: false}],
    });
    const events = readAll([
        item('item.completed', {id: 'item_5', type: 'file_change', changes, status: 'completed'}),
        item('item.completed', {id: 'item_6', type: 'web_search', query: 'MOC002301'}),
        item('item.started', todo(false)),
        item('item.updated', todo(true)),
        item('item.completed', todo(true)),
        item('item.completed', {id: 'item_8', type: 'reasoning', text: 'The QR code was missed.'}),
    ]);
    assert.deepEqual(events, [
        {type: 'tool-call', call: {id: 'item_5', name: 'apply_patch', input: {changes}}},
        {
            type: 'tool-result',
            call: {id: 'item_5', name: 'apply_patch', input: {changes}},
            output: 'add C:\\work\\notes.txt',
            isError: false
        },
        {type: 'tool-call', call: {id: 'item_6', name: 'web_search', input: {query: 'MOC002301'}}},
        {
            type: 'tool-result',
            call: {id: 'item_6', name: 'web_search', input: {query: 'MOC002301'}},
            output: '',
            isError: false
        },
        {type: 'tool-call', call: {id: 'item_7', name: 'todo_list', input: {items: todo(false).items}}},
        {
            type: 'tool-result',
            call: {id: 'item_7', name: 'todo_list', input: {items: todo(false).items}},
            output: '[x] Read the log\n[ ] Write the report',
            isError: false,
        },
        {type: 'thinking', id: 'item_8', text: 'The QR code was missed.'},
    ]);
});

test('codexStreamReader: a failed turn says why; a warning item and a reconnection are not the result', () => {
    const reader = codexStreamReader();
    const events = [
        line({type: 'thread.started', thread_id: 'thread-2'}),
        item('item.completed', {id: 'item_0', type: 'error', message: 'Model metadata for `x` not found.'}),
        line({type: 'turn.started'}),
        line({type: 'error', message: 'Reconnecting... 1/5'}),
        line({type: 'error', message: 'The \'x\' model is not supported when using Codex with a ChatGPT account.'}),
        line({
            type: 'turn.failed',
            error: {message: 'The \'x\' model is not supported when using Codex with a ChatGPT account.'}
        }),
    ].flatMap((l) => reader.read(l));
    assert.deepEqual(events.map((e) => e.type), ['init', 'result']);
    const result = events[1];
    assert.ok(result?.type === 'result');
    assert.equal(result.result.ok, false);
    assert.equal(result.result.status, 'error');
    assert.equal(result.result.error, 'The \'x\' model is not supported when using Codex with a ChatGPT account.');
    assert.equal(reader.error, 'The \'x\' model is not supported when using Codex with a ChatGPT account.');
});

test('codexStreamReader: a turn that fails without saying why takes the last error it gave', () => {
    const events = readAll([line({type: 'error', message: 'stream disconnected'}), line({type: 'turn.failed'})]);
    assert.deepEqual(events, [{
        type: 'result',
        result: {ok: false, status: 'error', sessionId: '', response: '', error: 'stream disconnected', denied: []}
    }]);
});

test('codexStreamReader: a resumed thread names its thread again, and what is not an event is skipped', () => {
    const reader = codexStreamReader();
    assert.deepEqual(reader.read('Reading prompt from stdin...'), []);
    assert.deepEqual(reader.read(line({type: 'thread.started', thread_id: 'thread-1'})), [{
        type: 'init',
        sessionId: 'thread-1'
    }]);
    assert.deepEqual(reader.read(line({type: 'something.new'})), []);
    assert.deepEqual(reader.read({type: 'item.completed', item: {id: 'item_0', type: 'agent_message', text: 'test'}}), [
        {type: 'text', id: 'item_0', text: 'test'},
    ]);
    assert.equal(reader.error, '');
});
