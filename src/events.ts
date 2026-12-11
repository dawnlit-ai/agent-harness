/**
 * What a run says as it goes, the same from every agent: Claude Code's
 * stream-json (whose lines are the Agent SDK's messages), agy's and Codex's
 * `--json` are each read into these. Nothing here reaches Node.
 */

/** Tokens as the agent counts them: `input_tokens`, `output_tokens`, and whatever else it adds. */
export type AgentUsage = Record<string, unknown>;

/** One tool the agent called. */
export interface AgentToolCall {
    /** What the agent knows the call by: Claude's `tool_use` id, agy's step, Codex's item. */
    id: string;
    /** The agent's own name for it: Claude's `Read` or `mcp__<server>__<tool>`, agy's `view_file` or `call_mcp_tool`, Codex's `shell` or the MCP tool's. */
    name: string;
    /** What it was given. agy's leaves out the `toolAction` and `toolSummary` agy adds for its own UI. */
    input: Record<string, unknown>;
    /** For agy's `call_mcp_tool` and Codex's MCP tool calls, the server and tool it calls, and what that tool is given. Claude says it in `name`. */
    mcp?: { server: string; tool: string; args: unknown };
}

/** How the run ended. */
export interface AgentResult {
    /** It finished as asked. */
    ok: boolean;
    /** How the agent said it ended: Claude's `success` or `error_max_turns`, agy's `SUCCESS` or `ERROR`, Codex's `success` or `error`. Absent when it said nothing. */
    status?: string;
    sessionId: string;
    /** The reply's text. */
    response: string;
    /** What went wrong, as the agent said it. */
    error?: string;
    /** The answer a JSON schema asked for. */
    structured?: unknown;
    durationMs?: number;
    /** Claude's alone. */
    turns?: number;
    /** Claude's alone: agy and Codex report no cost. */
    costUsd?: number;
    /** agy's and a resumed Codex thread's count the whole conversation, not this turn alone. */
    usage?: AgentUsage;
    /** What the agent's own permission settings refused: the tool for Claude, the kind of action (`mcp`) for agy. */
    denied: { action: string; displayName?: string }[];
}

export type AgentEvent =
    | {
    type: 'init';
    sessionId: string;
    model?: string;
    cwd?: string;
    tools?: string[];
    /** Claude's alone. */
    skills?: string[];
    /** Claude's alone. */
    mcpServers?: { name: string; status: string }[];
}
    /**
     * A block growing as the model writes it: `text` is all of it so far, so the
     * first delta's `text` is the delta. agy streams its replies; Claude its
     * thinking and a tool call's input as well; Codex none, as its replies come
     * whole. `id` is the reply's, and for
     * `tool-input` the call's, whose tool is `tool`.
     */
    | {
    type: 'delta';
    block: 'text' | 'thinking' | 'tool-input';
    id: string;
    delta: string;
    text: string;
    tool?: string
}
    /** A reply's text, whole. Empty when it wrote none. */
    | { type: 'text'; id: string; text: string; usage?: AgentUsage }
    /** Claude's thinking, whole. Empty when it is not shown. */
    | { type: 'thinking'; id: string; text: string }
    | { type: 'tool-call'; call: AgentToolCall }
    /** A tool call ended: `output` is what it gave back, or what went wrong. */
    | { type: 'tool-result'; call: AgentToolCall; output: string; isError: boolean }
    | { type: 'result'; result: AgentResult };

export interface AgentStreamReader {
    /** The session, once the agent has named it: what Claude's `--resume`, agy's `--conversation` and `codex exec resume` take. Empty before. */
    readonly sessionId: string;

    /**
     * The events one line of the agent's output holds, or one message as the
     * Agent SDK yields it. None for anything that is not one of its events.
     */
    read(line: string | object): AgentEvent[];
}

/** A line or a message, read loosely: an agent's output is not a contract, so each field is checked where it is read. */
export type Loose = Record<string, any>;

/** A line as JSON, or a message as it is. Undefined for anything but an object. */
export function asObject(line: string | object): Loose | undefined {
    let value: unknown = line;
    if (typeof line === 'string') {
        try {
            value = JSON.parse(line);
        } catch {
            // The agent talking, as agy's "Fetching available models..." is.
            return undefined;
        }
    }
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Loose) : undefined;
}

export const isObject = (value: unknown): value is Loose => value !== null && typeof value === 'object' && !Array.isArray(value);
