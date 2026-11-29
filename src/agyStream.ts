import {
    type AgentEvent,
    type AgentResult,
    type AgentStreamReader,
    type AgentToolCall,
    type AgentUsage,
    asObject
} from './events.js';

/**
 * What agy prints with `--output-format stream-json`, read into the events both
 * agents' readers give. One JSON object a line:
 *
 *   {"event":"init","conversation_id":…,"init":{"model","cwd","tools","permission_mode"}}
 *   {"event":"step_update","step_update":{"step_index","state":"ACTIVE"|"DONE"|"ERROR","step_type",
 *     "text_delta"?,"tool_name"?,"tool_info"?:{"name","parameters","output"?,"error"?},"usage"?}}
 *   {"event":"result","result":{"conversation_id","status":"SUCCESS"|…,"response","error"?,
 *     "structured_output"?,"duration_seconds"?,"usage"?,"denied_actions"?}}
 *
 * A step is one reply (`agent_response`) or one tool call (`tool`), updated
 * while it runs and ended by DONE or ERROR. Nothing here reaches Node.
 */

/* What is read of each line, loosely: agy's output is not a contract. */

interface ToolInfo {
    name?: string;
    parameters?: Record<string, unknown>;
    output?: unknown;
    error?: string | { type?: string; message?: string };
}

interface StepUpdate {
    step_index?: number;
    state?: string;
    step_type?: string;
    conversation_id?: string;
    text_delta?: unknown;
    tool_name?: string;
    tool_info?: ToolInfo;
    usage?: AgentUsage;
}

interface Line {
    event?: string;
    conversation_id?: string;
    init?: { model?: string; cwd?: string; tools?: string[] };
    step_update?: StepUpdate;
    result?: {
        conversation_id?: string;
        status?: string;
        response?: string;
        error?: string | { message?: string };
        structured_output?: unknown;
        duration_seconds?: number;
        usage?: AgentUsage;
        denied_actions?: { action: string; display_name?: string }[];
    };
}

const ended = (state: string | undefined): boolean => state === 'DONE' || state === 'ERROR';

function toolCall(id: string, update: StepUpdate): AgentToolCall {
    const info = update.tool_info ?? {};
    const name = info.name ?? update.tool_name ?? 'tool';
    const {toolAction: _action, toolSummary: _summary, ...input} = info.parameters ?? {};
    const call: AgentToolCall = {id, name, input};
    if (name === 'call_mcp_tool') {
        call.mcp = {
            server: String(input.ServerName ?? ''),
            tool: String(input.ToolName ?? ''),
            args: input.Arguments ?? {}
        };
    }
    return call;
}

/** What a tool gave back, or what went wrong with it. */
function toolOutput({output, error}: ToolInfo): string {
    if (typeof error === 'string') return error;
    if (error) return [error.type, error.message].filter(Boolean).join(': ');
    if (output === undefined) return '';
    return typeof output === 'string' ? output : JSON.stringify(output, null, 2);
}

/** Reads one run of agy. Make one for each run. */
export function agyStreamReader(): AgentStreamReader {
    let sessionId = '';
    /** Each reply's text so far, until it ends. */
    const texts = new Map<string, string>();
    /** Each tool call, as it was first seen. */
    const calls = new Map<string, AgentToolCall>();

    function step(update: StepUpdate): AgentEvent[] {
        const index = Number(update.step_index);
        if (!Number.isFinite(index)) return [];
        const id = String(index);
        if (update.conversation_id && !sessionId) sessionId = String(update.conversation_id);
        const done = ended(update.state);

        if (update.step_type === 'agent_response') {
            const delta = typeof update.text_delta === 'string' ? update.text_delta : '';
            const text = (texts.get(id) ?? '') + delta;
            texts.set(id, text);
            if (!done) return delta ? [{type: 'delta', block: 'text', id, delta, text}] : [];
            texts.delete(id);
            return [{type: 'text', id, text, ...(update.usage ? {usage: update.usage} : {})}];
        }

        if (update.step_type === 'tool') {
            const events: AgentEvent[] = [];
            let call = calls.get(id);
            if (!call) {
                call = toolCall(id, update);
                calls.set(id, call);
                events.push({type: 'tool-call', call});
            }
            if (done) {
                const info = update.tool_info ?? {};
                events.push({
                    type: 'tool-result',
                    call,
                    output: toolOutput(info),
                    isError: update.state === 'ERROR' || !!info.error
                });
            }
            return events;
        }

        // user_input, system_message, checkpoint and the rest.
        return [];
    }

    function result(r: NonNullable<Line['result']>): AgentResult {
        sessionId = String(r.conversation_id ?? sessionId);
        const error = typeof r.error === 'string' ? r.error : r.error?.message;
        return {
            ok: r.status === 'SUCCESS',
            ...(r.status ? {status: String(r.status)} : {}),
            sessionId,
            response: String(r.response ?? ''),
            ...(error ? {error} : {}),
            ...(r.structured_output !== undefined ? {structured: r.structured_output} : {}),
            ...(typeof r.duration_seconds === 'number' ? {durationMs: Math.round(r.duration_seconds * 1000)} : {}),
            ...(r.usage ? {usage: r.usage} : {}),
            denied: (r.denied_actions ?? []).map((d) => ({
                action: d.action,
                ...(d.display_name ? {displayName: d.display_name} : {}),
            })),
        };
    }

    return {
        read(input) {
            const line = asObject(input) as Line | undefined;
            switch (line?.event) {
                case 'init': {
                    sessionId = String(line.conversation_id ?? '');
                    const {model, cwd, tools} = line.init ?? {};
                    return [{
                        type: 'init',
                        sessionId,
                        ...(model ? {model} : {}),
                        ...(cwd ? {cwd} : {}),
                        ...(tools ? {tools} : {}),
                    }];
                }
                case 'step_update':
                    return step(line.step_update ?? {});
                case 'result':
                    return [{type: 'result', result: result(line.result ?? {})}];
                default:
                    return [];
            }
        },
        get sessionId() {
            return sessionId;
        },
    };
}
