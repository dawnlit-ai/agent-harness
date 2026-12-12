import type { AgentEvent, AgentStreamReader, AgentToolCall } from '../../events.js';
import { asObject, isObject, type Loose } from '../../loose.js';

/**
 * What the Codex CLI prints with `codex exec --json`, read into the events every
 * agent's reader gives. One JSON object a line:
 *
 *   {"type":"thread.started","thread_id":…}
 *   {"type":"turn.started"}
 *   {"type":"item.started"|"item.updated"|"item.completed","item":{"id":"item_0","type":…}}
 *   {"type":"turn.completed","usage":{"input_tokens","cached_input_tokens","output_tokens",…}}
 *   {"type":"turn.failed","error":{"message"}}
 *   {"type":"error","message"}
 *
 * An item is a reply (`agent_message`), reasoning, or a tool call: a shell
 * command (`command_execution`), an MCP tool call, a file change, a web search
 * or a to-do list. Item ids start again at `item_0` in each run. Codex sends no
 * deltas: a reply comes whole. Nothing here reaches Node.
 */

/** A reader of a Codex run, which also keeps what Codex last said went wrong. */
export interface CodexStreamReader extends AgentStreamReader {
    /**
     * Codex's last `error` event, empty when it gave none. A run that ends
     * before its turn does — a model the account cannot use, say — says why
     * there rather than in a result; one that goes on said it while
     * reconnecting.
     */
    readonly error: string;
}

/** An item that is a tool call, as the events name it. */
function toolCall(item: Loose): AgentToolCall {
    const id = String(item.id);
    switch (item.type) {
        case 'command_execution':
            return {id, name: 'shell', input: {command: String(item.command ?? '')}};
        case 'mcp_tool_call': {
            const args: unknown = item.arguments ?? {};
            const tool = String(item.tool ?? '');
            return {
                id,
                name: tool,
                input: isObject(args) ? args : {arguments: args},
                mcp: {server: String(item.server ?? ''), tool, args},
            };
        }
        case 'file_change':
            return {id, name: 'apply_patch', input: {changes: item.changes ?? []}};
        case 'web_search':
            return {id, name: 'web_search', input: {query: String(item.query ?? '')}};
        case 'todo_list':
            return {id, name: 'todo_list', input: {items: item.items ?? []}};
        default: {
            const {id: _id, type, status: _status, ...input} = item;
            return {id, name: String(type ?? 'tool'), input};
        }
    }
}

/** What a tool call gave back once it completed, and whether it failed. */
function toolResult(item: Loose): { output: string; isError: boolean } {
    const failed = item.status === 'failed' || item.status === 'declined';
    switch (item.type) {
        case 'command_execution': {
            const code = typeof item.exit_code === 'number' ? item.exit_code : null;
            const isError = failed || (code !== null && code !== 0);
            const output = String(item.aggregated_output ?? '');
            if (output || !isError) return {output, isError};
            // Refused by the sandbox or the approval policy, it has neither output nor exit code.
            return {output: code === null ? 'The command was refused or did not start.' : `Exit code ${code}`, isError};
        }
        case 'mcp_tool_call': {
            if (item.error) {
                const error: unknown = item.error;
                return {
                    output: isObject(error) ? String(error.message ?? JSON.stringify(error)) : String(error),
                    isError: true
                };
            }
            const result: Loose = isObject(item.result) ? item.result : {};
            const parts: unknown[] = Array.isArray(result.content) ? result.content : [];
            const text = parts
                .filter((p): p is Loose => isObject(p) && p.type === 'text')
                .map((p) => String(p.text ?? ''))
                .join('\n');
            return {
                output: text || (result.structured_content ? JSON.stringify(result.structured_content) : ''),
                isError: failed || result.is_error === true,
            };
        }
        case 'file_change': {
            const changes: unknown[] = Array.isArray(item.changes) ? item.changes : [];
            const said = changes.filter(isObject).map((c) => `${c.kind ?? 'update'} ${c.path ?? ''}`.trim());
            return {output: said.join('\n'), isError: failed};
        }
        case 'todo_list': {
            const items: unknown[] = Array.isArray(item.items) ? item.items : [];
            const said = items.filter(isObject).map((t) => `${t.completed ? '[x]' : '[ ]'} ${t.text ?? ''}`);
            return {output: said.join('\n'), isError: failed};
        }
        default:
            return {output: '', isError: failed};
    }
}

/** A reader for one run of `codex exec --json` (or `codex exec resume … --json`). Make one per run. */
export function codexStreamReader(): CodexStreamReader {
    let sessionId = '';
    /** The latest reply: what the turn's result answers with. */
    let response = '';
    let error = '';
    /** Tool calls already given, by item id, so one only reported completed is given first. */
    const called = new Map<string, AgentToolCall>();
    const startedAt = Date.now();

    function item(event: string, it: unknown): AgentEvent[] {
        if (!isObject(it) || typeof it.id !== 'string') return [];
        const done = event === 'item.completed';
        switch (it.type) {
            case 'agent_message':
                if (!done) return [];
                response = String(it.text ?? '');
                return [{type: 'text', id: it.id, text: response}];
            case 'reasoning':
                return done ? [{type: 'thinking', id: it.id, text: String(it.text ?? '')}] : [];
            case 'error':
                // A warning, such as a model Codex has no metadata for: the run goes on.
                return [];
            default: {
                const events: AgentEvent[] = [];
                let call = called.get(it.id);
                if (!call) {
                    call = toolCall(it);
                    called.set(it.id, call);
                    events.push({type: 'tool-call', call});
                }
                if (done) events.push({type: 'tool-result', call, ...toolResult(it)});
                return events;
            }
        }
    }

    function result(ok: boolean, usage: unknown, message = ''): AgentEvent {
        return {
            type: 'result',
            result: {
                ok,
                status: ok ? 'success' : 'error',
                sessionId,
                response,
                ...(ok ? {} : {error: message || error || 'Codex ended the turn with an error.'}),
                durationMs: Date.now() - startedAt,
                ...(isObject(usage) ? {usage} : {}),
                denied: [],
            },
        };
    }

    return {
        get sessionId() {
            return sessionId;
        },
        get error() {
            return error;
        },
        read(line) {
            const e = asObject(line);
            if (!e) return [];
            switch (e.type) {
                case 'thread.started':
                    sessionId = String(e.thread_id ?? sessionId);
                    return [{type: 'init', sessionId}];
                case 'item.started':
                case 'item.updated':
                case 'item.completed':
                    return item(e.type, e.item);
                case 'turn.completed':
                    return [result(true, e.usage)];
                case 'turn.failed':
                    return [result(false, undefined, isObject(e.error) ? String(e.error.message ?? '') : '')];
                case 'error':
                    error = String(e.message ?? '');
                    return [];
                default:
                    return [];
            }
        },
    };
}
