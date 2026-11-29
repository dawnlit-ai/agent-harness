// Reading what a run of agy prints with --output-format stream-json.
import assert from 'node:assert/strict';
import test from 'node:test';

import { type AgentEvent, agyStreamReader } from '../dist/index.js';

const line = (event: unknown): string => JSON.stringify(event);
const step = (update: Record<string, unknown>): string => line({event: 'step_update', step_update: update});

/** Every event the lines hold, read in order by one reader. */
function readAll(lines: (string | object)[]): AgentEvent[] {
    const reader = agyStreamReader();
    return lines.flatMap((l) => reader.read(l));
}

test('agyStreamReader: the init names the session, the model and the tools', () => {
    const reader = agyStreamReader();
    const events = reader.read(line({
        event: 'init',
        conversation_id: 'conv-1',
        init: {model: 'gemini-4-argon-high', cwd: '/work', tools: ['view_file'], permission_mode: 'default'},
    }));
    assert.deepEqual(events, [
        {type: 'init', sessionId: 'conv-1', model: 'gemini-4-argon-high', cwd: '/work', tools: ['view_file']},
    ]);
    assert.equal(reader.sessionId, 'conv-1');
});

test('agyStreamReader: a reply grows delta by delta, then ends with all its text', () => {
    assert.deepEqual(readAll([
        step({step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Let me '}),
        step({step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: ''}),
        step({step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'look.'}),
        step({step_index: 1, state: 'DONE', step_type: 'agent_response', usage: {output_tokens: 3}}),
    ]), [
        {type: 'delta', block: 'text', id: '1', delta: 'Let me ', text: 'Let me '},
        {type: 'delta', block: 'text', id: '1', delta: 'look.', text: 'Let me look.'},
        {type: 'text', id: '1', text: 'Let me look.', usage: {output_tokens: 3}},
    ]);
});

test('agyStreamReader: a reply that ends at once, or in an error, keeps its text', () => {
    assert.deepEqual(readAll([
        step({step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'All done.'}),
        step({step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Trying'}),
        step({step_index: 2, state: 'ERROR', step_type: 'agent_response'}),
    ]), [
        {type: 'text', id: '1', text: 'All done.'},
        {type: 'delta', block: 'text', id: '2', delta: 'Trying', text: 'Trying'},
        {type: 'text', id: '2', text: 'Trying'},
    ]);
});

test('agyStreamReader: a tool call, without the fields agy adds for its own UI, then its output', () => {
    const call = {id: '2', name: 'view_file', input: {AbsolutePath: '/work/a.txt'}};
    assert.deepEqual(readAll([
        step({
            step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'view_file',
            tool_info: {
                name: 'view_file',
                parameters: {AbsolutePath: '/work/a.txt', toolAction: 'Viewing', toolSummary: 'a.txt'}
            },
        }),
        step({step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_info: {name: 'view_file'}}),
        step({step_index: 2, state: 'DONE', step_type: 'tool', tool_info: {name: 'view_file', output: 'hello'}}),
    ]), [
        {type: 'tool-call', call},
        {type: 'tool-result', call, output: 'hello', isError: false},
    ]);
});

test('agyStreamReader: an MCP call names its server, its tool and what the tool is given', () => {
    const [called, ended] = readAll([
        step({
            step_index: 3, state: 'DONE', step_type: 'tool',
            tool_info: {
                name: 'call_mcp_tool',
                parameters: {
                    ServerName: 'app_email',
                    ToolName: 'draft_reply',
                    Arguments: {to: 'a@b.c'},
                    toolSummary: 'draft'
                },
            },
        }),
    ]);
    const call = {
        id: '3',
        name: 'call_mcp_tool',
        input: {ServerName: 'app_email', ToolName: 'draft_reply', Arguments: {to: 'a@b.c'}},
        mcp: {server: 'app_email', tool: 'draft_reply', args: {to: 'a@b.c'}},
    };
    assert.deepEqual(called, {type: 'tool-call', call});
    // An MCP call agy's settings refused ends done with nothing to show for it.
    assert.deepEqual(ended, {type: 'tool-result', call, output: '', isError: false});
});

test('agyStreamReader: a tool that failed says what went wrong, whether it ended in ERROR or not', () => {
    const results = readAll([
        step({
            step_index: 4, state: 'ERROR', step_type: 'tool',
            tool_info: {name: 'run_command', error: {type: 'PERMISSION_DENIED', message: 'command is not allowed'}},
        }),
        step({
            step_index: 5,
            state: 'DONE',
            step_type: 'tool',
            tool_info: {name: 'view_file', error: {message: 'not found'}}
        }),
        step({step_index: 6, state: 'DONE', step_type: 'tool', tool_info: {name: 'list_dir', output: {entries: 2}}}),
    ]).filter((e) => e.type === 'tool-result');
    assert.deepEqual(results.map((r) => [r.output, r.isError]), [
        ['PERMISSION_DENIED: command is not allowed', true],
        ['not found', true],
        ['{\n  "entries": 2\n}', false],
    ]);
});

test('agyStreamReader: the result, with what went wrong as text however agy gave it', () => {
    const reader = agyStreamReader();
    reader.read(line({event: 'init', conversation_id: 'conv-1', init: {}}));
    assert.deepEqual(reader.read(line({
        event: 'result',
        result: {
            conversation_id: 'conv-1',
            status: 'SUCCESS',
            response: 'All done.',
            structured_output: {a: 1},
            duration_seconds: 4.25,
            usage: {input_tokens: 100},
            denied_actions: [{action: 'mcp', display_name: 'MCP tool'}],
        },
    })), [{
        type: 'result',
        result: {
            ok: true, status: 'SUCCESS', sessionId: 'conv-1', response: 'All done.', structured: {a: 1},
            durationMs: 4250, usage: {input_tokens: 100}, denied: [{action: 'mcp', displayName: 'MCP tool'}],
        },
    }]);
    assert.deepEqual(readAll([line({event: 'result', result: {status: 'ERROR', error: {message: 'model failed'}}})]), [
        {
            type: 'result',
            result: {ok: false, status: 'ERROR', sessionId: '', response: '', error: 'model failed', denied: []}
        },
    ]);
    assert.deepEqual(readAll([line({event: 'result', result: {error: 'quota exhausted'}})]), [
        {type: 'result', result: {ok: false, sessionId: '', response: '', error: 'quota exhausted', denied: []}},
    ]);
});

test('agyStreamReader: a step names the session when no init did', () => {
    const reader = agyStreamReader();
    reader.read(step({step_index: 0, state: 'DONE', step_type: 'user_input', conversation_id: 'conv-2'}));
    assert.equal(reader.sessionId, 'conv-2');
});

test('agyStreamReader: a line already parsed reads as its text does', () => {
    const update = {
        event: 'step_update',
        step_update: {step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'Hi'}
    };
    assert.deepEqual(readAll([update]), readAll([line(update)]));
});

test('agyStreamReader: what is not one of its events holds none', () => {
    assert.deepEqual(readAll([
        'Fetching available models...',
        '',
        'null',
        '[1, 2]',
        line({event: 'heartbeat'}),
        step({state: 'DONE', step_type: 'agent_response', text_delta: 'no step index'}),
        step({step_index: 0, state: 'DONE', step_type: 'user_input'}),
    ]), []);
});
