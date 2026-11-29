import {
    type AgentEvent,
    type AgentResult,
    type AgentStreamReader,
    type AgentToolCall,
    asObject,
    isObject,
    type Loose
} from './events.js';

/**
 * What Claude Code prints with `--output-format stream-json --verbose`, read into
 * the events both agents' readers give. Its lines are the Agent SDK's messages,
 * so what `query()` yields reads the same:
 *
 *   {"type":"system","subtype":"init","session_id","model","cwd","tools","mcp_servers","skills",…}
 *   {"type":"stream_event","event":{"type":"content_block_delta","index","delta":{…}},…}  with --include-partial-messages
 *   {"type":"assistant","message":{"id","content":[{"type":"text"|"thinking"|"tool_use",…}],"usage"},…}
 *   {"type":"user","message":{"content":[{"type":"tool_result","tool_use_id","content","is_error"?}]},…}
 *   {"type":"result","subtype":"success"|"error_max_turns"|…,"is_error","result"?,"structured_output"?,
 *     "errors"?,"duration_ms","num_turns","total_cost_usd","usage","permission_denials",…}
 *
 * Nothing here reaches Node.
 */

type Block = 'text' | 'thinking' | 'tool-input';

/** What each streamed block is, by its `content_block_start`. Others — redacted thinking, a server's tool — show nothing while they grow. */
const BLOCKS: Record<string, Block> = {text: 'text', thinking: 'thinking', tool_use: 'tool-input'};

const blocksOf = (message: unknown): Loose[] =>
    isObject(message) && Array.isArray(message.content) ? message.content.filter(isObject) : [];

const strings = (value: unknown): string[] | undefined =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : undefined;

/** What a tool gave back, as text: an image or a document in it is named rather than shown. */
function toolOutput(content: unknown): string {
    if (typeof content === 'string') return content;
    if (content === undefined || content === null) return '';
    if (Array.isArray(content)) {
        return content
            .map((part) => (isObject(part) && part.type === 'text' ? String(part.text ?? '') : `[${(isObject(part) && part.type) || 'block'}]`))
            .join('\n');
    }
    return JSON.stringify(content);
}

/** Reads one run of Claude Code. Make one for each run. */
export function claudeStreamReader(): AgentStreamReader {
    let sessionId = '';
    /** The message being streamed: what its deltas belong to. */
    let messageId = '';
    /** Its blocks as they stream, by index: what each is, and its text so far. */
    const streaming = new Map<number, { block: Block; id: string; tool?: string; text: string }>();
    /** Each tool call, so its result can name it. */
    const calls = new Map<string, AgentToolCall>();

    function stream(event: Loose): AgentEvent[] {
        const index = Number(event.index);
        switch (event.type) {
            case 'message_start':
                messageId = String(event.message?.id ?? '');
                streaming.clear();
                return [];
            case 'content_block_start': {
                const content = isObject(event.content_block) ? event.content_block : {};
                const block = BLOCKS[String(content.type)];
                if (!block) {
                    streaming.delete(index);
                    return [];
                }
                streaming.set(index, block === 'tool-input'
                    ? {block, id: String(content.id ?? ''), tool: String(content.name ?? 'tool'), text: ''}
                    : {block, id: messageId, text: ''});
                return [];
            }
            case 'content_block_delta': {
                const growing = streaming.get(index);
                const delta = isObject(event.delta) ? event.delta : {};
                // A thinking block's signature arrives as a delta too, with none of these.
                const more = delta.text ?? delta.thinking ?? delta.partial_json;
                if (!growing || typeof more !== 'string' || !more) return [];
                growing.text += more;
                return [{
                    type: 'delta',
                    block: growing.block,
                    id: growing.id,
                    delta: more,
                    text: growing.text,
                    ...(growing.tool ? {tool: growing.tool} : {}),
                }];
            }
            case 'content_block_stop':
                streaming.delete(index);
                return [];
            default:
                return [];
        }
    }

    function assistant(message: unknown): AgentEvent[] {
        const id = isObject(message) ? String(message.id ?? '') : '';
        const usage = isObject(message) && isObject(message.usage) ? {usage: message.usage} : {};
        return blocksOf(message).flatMap((block): AgentEvent[] => {
            switch (block.type) {
                case 'text':
                    return [{type: 'text', id, text: String(block.text ?? ''), ...usage}];
                case 'thinking':
                    return [{type: 'thinking', id, text: String(block.thinking ?? '')}];
                case 'tool_use': {
                    const call: AgentToolCall = {
                        id: String(block.id ?? ''),
                        name: String(block.name ?? 'tool'),
                        input: isObject(block.input) ? block.input : {},
                    };
                    calls.set(call.id, call);
                    return [{type: 'tool-call', call}];
                }
                default:
                    return [];
            }
        });
    }

    function user(message: unknown): AgentEvent[] {
        return blocksOf(message)
            .filter((block) => block.type === 'tool_result')
            .map((block): AgentEvent => {
                const id = String(block.tool_use_id ?? '');
                return {
                    type: 'tool-result',
                    call: calls.get(id) ?? {id, name: 'tool', input: {}},
                    output: toolOutput(block.content),
                    isError: !!block.is_error,
                };
            });
    }

    function result(r: Loose): AgentResult {
        const status = typeof r.subtype === 'string' ? r.subtype : undefined;
        const ok = status === 'success' && !r.is_error;
        const response = typeof r.result === 'string' ? r.result : '';
        // An error subtype lists what went wrong; a success that is an error, an API error say, says it as its result.
        const error = ok ? '' : strings(r.errors)?.join('\n') || (r.is_error ? response : '');
        const denials = Array.isArray(r.permission_denials) ? r.permission_denials.filter(isObject) : [];
        return {
            ok,
            ...(status ? {status} : {}),
            sessionId,
            response,
            ...(error ? {error} : {}),
            ...(r.structured_output !== undefined ? {structured: r.structured_output} : {}),
            ...(typeof r.duration_ms === 'number' ? {durationMs: r.duration_ms} : {}),
            ...(typeof r.num_turns === 'number' ? {turns: r.num_turns} : {}),
            ...(typeof r.total_cost_usd === 'number' ? {costUsd: r.total_cost_usd} : {}),
            ...(isObject(r.usage) ? {usage: r.usage} : {}),
            denied: denials.map((d) => ({action: String(d.tool_name ?? '')})),
        };
    }

    return {
        read(input) {
            const message = asObject(input);
            if (!message) return [];
            if (typeof message.session_id === 'string' && message.session_id && (!sessionId || message.type === 'result')) {
                sessionId = message.session_id;
            }
            switch (message.type) {
                case 'system': {
                    if (message.subtype !== 'init') return [];
                    const tools = strings(message.tools);
                    const skills = strings(message.skills);
                    const servers = Array.isArray(message.mcp_servers) ? message.mcp_servers.filter(isObject) : undefined;
                    return [{
                        type: 'init',
                        sessionId,
                        ...(typeof message.model === 'string' ? {model: message.model} : {}),
                        ...(typeof message.cwd === 'string' ? {cwd: message.cwd} : {}),
                        ...(tools ? {tools} : {}),
                        ...(skills ? {skills} : {}),
                        ...(servers ? {
                            mcpServers: servers.map((s) => ({
                                name: String(s.name ?? ''),
                                status: String(s.status ?? '')
                            }))
                        } : {}),
                    }];
                }
                case 'stream_event':
                    // A subagent's blocks would interleave with the run's own.
                    return message.parent_tool_use_id || !isObject(message.event) ? [] : stream(message.event);
                case 'assistant':
                    return assistant(message.message);
                case 'user':
                    return user(message.message);
                case 'result':
                    return [{type: 'result', result: result(message)}];
                default:
                    return [];
            }
        },
        get sessionId() {
            return sessionId;
        },
    };
}
