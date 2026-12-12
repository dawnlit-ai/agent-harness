/**
 * What an agent says — a line it prints, a message the Agent SDK yields, an
 * answer of Codex's app server — read loosely: none of it is a contract, so
 * each field is checked where it is read. Nothing here reaches Node.
 */

/** A line or a message, read loosely. */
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
