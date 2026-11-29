// Reading what Claude Code prints with --output-format stream-json, and the Agent SDK's messages.
import assert from 'node:assert/strict';
import test from 'node:test';

import { type AgentEvent, claudeStreamReader } from '../dist/index.js';

/** One streamed event, as `--include-partial-messages` prints it. */
const stream = (event: Record<string, unknown>, parent: string | null = null) =>
    ({type: 'stream_event', event, parent_tool_use_id: parent, session_id: 's-1'});
const assistant = (id: string, content: unknown[]) =>
    ({
        type: 'assistant',
        message: {id, role: 'assistant', content, usage: {output_tokens: 2}},
        parent_tool_use_id: null,
        session_id: 's-1'
    });
const user = (content: unknown) => ({
    type: 'user',
    message: {role: 'user', content},
    parent_tool_use_id: null,
    session_id: 's-1'
});

/** Every event the messages hold, read in order by one reader, each as a line of text as the CLI prints it. */
function readAll(messages: object[]): AgentEvent[] {
    const reader = claudeStreamReader();
    return messages.flatMap((m) => reader.read(JSON.stringify(m)));
}

test('claudeStreamReader: the init names the session, the model, the tools, the skills and the MCP servers', () => {
    const reader = claudeStreamReader();
    const events = reader.read({
        type: 'system', subtype: 'init', session_id: 's-1', model: 'claude-opus-5-5', cwd: '/work',
        tools: ['Read', 'mcp__email__draft'], skills: ['triage'], mcp_servers: [{name: 'email', status: 'connected'}],
    });
    assert.deepEqual(events, [{
        type: 'init', sessionId: 's-1', model: 'claude-opus-5-5', cwd: '/work',
        tools: ['Read', 'mcp__email__draft'], skills: ['triage'], mcpServers: [{name: 'email', status: 'connected'}],
    }]);
    assert.equal(reader.sessionId, 's-1');
});

test('claudeStreamReader: thinking, text and a tool call\'s input grow delta by delta', () => {
    assert.deepEqual(readAll([
        stream({type: 'message_start', message: {id: 'msg_1'}}),
        stream({type: 'content_block_start', index: 0, content_block: {type: 'thinking', thinking: ''}}),
        stream({type: 'content_block_delta', index: 0, delta: {type: 'thinking_delta', thinking: 'Hmm'}}),
        // The signature comes as a delta with nothing to show.
        stream({type: 'content_block_delta', index: 0, delta: {type: 'signature_delta', signature: 'sig'}}),
        stream({type: 'content_block_stop', index: 0}),
        stream({type: 'content_block_start', index: 1, content_block: {type: 'text', text: ''}}),
        stream({type: 'content_block_delta', index: 1, delta: {type: 'text_delta', text: 'Read'}}),
        stream({type: 'content_block_delta', index: 1, delta: {type: 'text_delta', text: 'ing.'}}),
        stream({
            type: 'content_block_start',
            index: 2,
            content_block: {type: 'tool_use', id: 'toolu_1', name: 'Read', input: {}}
        }),
        stream({
            type: 'content_block_delta',
            index: 2,
            delta: {type: 'input_json_delta', partial_json: '{"file_path":'}
        }),
        // A block that shows nothing while it grows.
        stream({type: 'content_block_start', index: 3, content_block: {type: 'redacted_thinking', data: 'x'}}),
        stream({type: 'content_block_delta', index: 3, delta: {type: 'text_delta', text: 'not shown'}}),
    ]), [
        {type: 'delta', block: 'thinking', id: 'msg_1', delta: 'Hmm', text: 'Hmm'},
        {type: 'delta', block: 'text', id: 'msg_1', delta: 'Read', text: 'Read'},
        {type: 'delta', block: 'text', id: 'msg_1', delta: 'ing.', text: 'Reading.'},
        {
            type: 'delta',
            block: 'tool-input',
            id: 'toolu_1',
            delta: '{"file_path":',
            text: '{"file_path":',
            tool: 'Read'
        },
    ]);
});

test('claudeStreamReader: a subagent\'s deltas are left out, as they would interleave with the run\'s own', () => {
    assert.deepEqual(readAll([
        stream({type: 'content_block_start', index: 0, content_block: {type: 'text', text: ''}}, 'toolu_9'),
        stream({type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text: 'sub'}}, 'toolu_9'),
    ]), []);
});

test('claudeStreamReader: each whole block, and each tool result named by its call', () => {
    const call = {id: 'toolu_1', name: 'Read', input: {file_path: '/work/a.txt'}};
    assert.deepEqual(readAll([
        assistant('msg_1', [{type: 'thinking', thinking: 'Hmm', signature: 'sig'}]),
        assistant('msg_1', [{type: 'text', text: 'Reading.'}]),
        assistant('msg_1', [{type: 'tool_use', id: 'toolu_1', name: 'Read', input: {file_path: '/work/a.txt'}}]),
        user([{type: 'tool_result', tool_use_id: 'toolu_1', content: 'hello'}]),
        user([{
            type: 'tool_result',
            tool_use_id: 'toolu_1',
            content: [{type: 'text', text: 'page'}, {type: 'image', source: {}}]
        }]),
        user([{type: 'tool_result', tool_use_id: 'toolu_7', is_error: true, content: 'failed'}]),
        user([{type: 'tool_result', tool_use_id: 'toolu_1'}]),
        user('a prompt, not a tool result'),
    ]), [
        {type: 'thinking', id: 'msg_1', text: 'Hmm'},
        {type: 'text', id: 'msg_1', text: 'Reading.', usage: {output_tokens: 2}},
        {type: 'tool-call', call},
        {type: 'tool-result', call, output: 'hello', isError: false},
        {type: 'tool-result', call, output: 'page\n[image]', isError: false},
        {type: 'tool-result', call: {id: 'toolu_7', name: 'tool', input: {}}, output: 'failed', isError: true},
        {type: 'tool-result', call, output: '', isError: false},
    ]);
});

test('claudeStreamReader: a result that succeeded', () => {
    assert.deepEqual(readAll([{
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done.',
        structured_output: {a: 1},
        duration_ms: 1234,
        num_turns: 3,
        total_cost_usd: 0.01,
        usage: {input_tokens: 10},
        permission_denials: [],
        session_id: 's-1',
    }]), [{
        type: 'result',
        result: {
            ok: true, status: 'success', sessionId: 's-1', response: 'Done.', structured: {a: 1},
            durationMs: 1234, turns: 3, costUsd: 0.01, usage: {input_tokens: 10}, denied: [],
        },
    }]);
});

test('claudeStreamReader: a result that failed says what went wrong, and what the settings refused', () => {
    const [maxTurns] = readAll([{
        type: 'result', subtype: 'error_max_turns', is_error: true, errors: ['Reached the maximum number of turns'],
        permission_denials: [{tool_name: 'Bash', tool_use_id: 'toolu_5', tool_input: {}}], session_id: 's-1',
    }]);
    assert.deepEqual(maxTurns, {
        type: 'result',
        result: {
            ok: false, status: 'error_max_turns', sessionId: 's-1', response: '',
            error: 'Reached the maximum number of turns', denied: [{action: 'Bash'}],
        },
    });
    // An API error ends as a success that is an error, and says it as its result.
    const [apiError] = readAll([{
        type: 'result',
        subtype: 'success',
        is_error: true,
        result: 'API Error: 529 overloaded',
        session_id: 's-1'
    }]);
    assert.equal(apiError?.type === 'result' && apiError.result.ok, false);
    assert.equal(apiError?.type === 'result' && apiError.result.error, 'API Error: 529 overloaded');
});

test('claudeStreamReader: a message the Agent SDK yields reads as its line does', () => {
    const message = assistant('msg_1', [{type: 'text', text: 'Hi'}]);
    assert.deepEqual(claudeStreamReader().read(message), claudeStreamReader().read(JSON.stringify(message)));
});

test('claudeStreamReader: what is not one of its events holds none', () => {
    assert.deepEqual(readAll([
        {type: 'system', subtype: 'compact_boundary'},
        {type: 'stream_event', event: {type: 'message_delta'}},
        {type: 'rate_limit_event'},
    ]), []);
    assert.deepEqual(claudeStreamReader().read('not JSON'), []);
});
