// Fixtures: what agy and Codex print, and stand-ins for them that print it.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { GetAccountRateLimitsResponse, GetAccountResponse, ModelListResponse } from './codexAppServer.ts';

export const isWindows = process.platform === 'win32';

/** A fresh folder of the test's own. */
export const tempDir = (name = 'agent-harness-'): string => mkdtempSync(join(tmpdir(), name));

/** `agy models` as agy prints it, its "Fetching…" line included. */
export const AGY_MODELS = [
    'Fetching available models...',
    'gemini-4-neon-high\tGemini 4 Neon (High)',
    'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)',
    'gemini-4-neon-medium\tGemini 4 Neon (Medium)',
    'gemini-4-neon-low\tGemini 4 Neon (Low)',
    'gemini-4-argon-medium\tGemini 4 Argon (Medium)',
    'gemini-4-argon-high\tGemini 4 Argon (High)',
    'gemini-4-argon-low\tGemini 4 Argon (Low)',
    'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
    'gemini-pro-orchestrator\tOrchestrator (Carbon)',
    'gemini-3.8-flash-high\tGemini 3.8 Flash (High)',
    'gemini-3.8-flash-medium\tGemini 3.8 Flash (Medium)',
    'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)',
    'claude-opus-5-5-low\tClaude Opus 5.5 (Low)',
    'claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)',
    'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
    'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)',
].join('\n');

/** When the used-up group's quota comes back in the `/usage` fixture. */
export const USED_UP_UNTIL = '2099-01-01T00:00:00Z';

/**
 * `agy -p /usage --output-format json` as agy answers it, but with the
 * Claude and GPT group's week used up. Its unused 5-hour window resets at the
 * epoch, as agy says of a window nothing has been taken from.
 */
export const AGY_USAGE = JSON.stringify({
    conversation_id: '',
    status: 'SUCCESS',
    command: {
        name: 'usage',
        data: {
            groups: [
                {
                    name: 'Gemini Models',
                    description: 'Models within this group: Gemini 4 Neon, Gemini 4 Argon, Orchestrator (Neon), Orchestrator (Carbon), Gemini 3.8 Flash',
                    buckets: [
                        {
                            id: 'gemini-weekly',
                            window: 'weekly',
                            remaining_fraction: 0.8188685178756714,
                            reset_time: '2026-11-30T22:34:51Z'
                        },
                        {
                            id: 'gemini-5h',
                            window: '5h',
                            remaining_fraction: 0.9899333119392395,
                            reset_time: '2026-11-24T23:56:38Z'
                        },
                    ],
                },
                {
                    name: 'Claude and GPT models',
                    description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B',
                    buckets: [
                        {id: '3p-weekly', window: 'weekly', remaining_fraction: 0.001, reset_time: USED_UP_UNTIL},
                        {id: '3p-5h', window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z'},
                    ],
                },
            ],
        },
    },
});

/** What the stand-in prints, each a fixture unless given. */
export interface FakeAgyOutput {
    models?: string;
    usage?: string;
    version?: string;
}

/**
 * A stand-in for agy in `dir`: answers `--version`, `models` and `-p /usage`
 * from the fixtures, and anything else by failing. On Windows it is a launcher
 * script, as npm would install it, so it is started through cmd.
 */
export function fakeAgy(dir: string, {
    models = AGY_MODELS,
    usage = AGY_USAGE,
    version = '9.9.9'
}: FakeAgyOutput = {}): string {
    writeFileSync(join(dir, 'models.txt'), models + '\n');
    writeFileSync(join(dir, 'usage.json'), usage + '\n');
    writeFileSync(join(dir, 'version.txt'), version + '\n');
    if (isWindows) {
        const exe = join(dir, 'agy.cmd');
        writeFileSync(exe, [
            '@echo off',
            'if "%~1"=="--version" (type "%~dp0version.txt" & exit /b 0)',
            'if "%~1"=="models" (type "%~dp0models.txt" & exit /b 0)',
            'if "%~1"=="-p" (type "%~dp0usage.json" & exit /b 0)',
            'echo Error: unknown command %1 1>&2',
            'exit /b 2',
            '',
        ].join('\r\n'));
        return exe;
    }
    const exe = join(dir, 'agy');
    writeFileSync(exe, [
        '#!/bin/sh',
        'here=$(dirname "$0")',
        'case "$1" in',
        '  --version) cat "$here/version.txt" ;;',
        '  models) cat "$here/models.txt" ;;',
        '  -p) cat "$here/usage.json" ;;',
        '  *) echo "Error: unknown command $1" >&2; exit 2 ;;',
        'esac',
        '',
    ].join('\n'));
    chmodSync(exe, 0o755);
    return exe;
}

/** When the account's limit comes back in the rate-limit fixture: 2099-01-01, in seconds. */
export const CODEX_RESETS_AT = 4_070_908_800;

/** Some of what Codex's app server answers, at any depth, each field typed as Codex types it. */
export type PartOf<T> = T extends object ? { [K in keyof T]?: PartOf<T[K]> } : T;

/**
 * What a signed-in Codex's app server answers, each by the method asked:
 * checked against its types, which `npm run codex-types` writes.
 */
export const CODEX_ANSWERS: Record<string, unknown> = {
    'account/read': {
        account: {type: 'chatgpt', email: 'someone@example.com', planType: 'plus', workspaceName: null},
        requiresOpenaiAuth: true,
    } satisfies PartOf<GetAccountResponse>,
    'account/rateLimits/read': {
        ordinaryUsageAllowed: false,
        rateLimits: {
            limitId: 'codex',
            limitName: null,
            primary: {usedPercent: 12.4, windowDurationMins: 300, resetsAt: 1_799_000_000},
            secondary: {usedPercent: 100, windowDurationMins: 10_080, resetsAt: CODEX_RESETS_AT},
            planType: 'plus',
        },
    } satisfies PartOf<GetAccountRateLimitsResponse>,
    'model/list': {
        data: [
            {
                id: 'gpt-6-sol',
                model: 'gpt-6-sol',
                displayName: 'GPT-6-Sol',
                description: 'Frontier model for complex work.',
                hidden: false,
                isDefault: true,
                defaultReasoningEffort: 'medium',
                supportedReasoningEfforts: [
                    {reasoningEffort: 'low', description: 'Fast responses with lighter reasoning'},
                    {reasoningEffort: 'medium', description: 'Balances speed and reasoning depth'},
                    {reasoningEffort: 'high', description: 'Greater reasoning depth'},
                ],
            },
            {
                id: 'gpt-6-luna',
                model: 'gpt-6-luna',
                displayName: 'GPT-6-Luna',
                description: 'Fast and affordable model for easier tasks.',
                hidden: false,
                supportedReasoningEfforts: [{reasoningEffort: 'low'}, {reasoningEffort: 'medium'}],
            },
            {id: 'codex-auto-review', displayName: 'Codex Auto Review', hidden: true, supportedReasoningEfforts: []},
        ],
        nextCursor: null,
    } satisfies PartOf<ModelListResponse>,
};

/** What the stand-in Codex prints, each a fixture unless given. */
export interface FakeCodexOutput {
    /**
     * By method, and a page after the first by method and cursor (`'model/list
     * page-2'`); an answer given as `{error}` is answered as an error.
     */
    answers?: Record<string, unknown>;
    version?: string;
}

/**
 * A stand-in for the Codex CLI in `dir`: answers `--version`, and as `codex
 * app-server` each JSON-RPC call from the fixtures, a notification first as
 * Codex sends them, then waits to be stopped. It is a Node script behind a
 * launcher script (on Windows as npm would install it, so it is started
 * through cmd).
 */
export function fakeCodex(dir: string, {
    answers = CODEX_ANSWERS,
    version = 'codex-cli 9.9.9'
}: FakeCodexOutput = {}): string {
    writeFileSync(join(dir, 'answers.json'), JSON.stringify(answers));
    writeFileSync(join(dir, 'fake-codex.mjs'), [
        "import { readFileSync } from 'node:fs';",
        "import { createInterface } from 'node:readline';",
        "const here = new URL('.', import.meta.url);",
        "const [command] = process.argv.slice(2);",
        `if (command === '--version') { console.log(${JSON.stringify(version)}); process.exit(0); }`,
        "if (command !== 'app-server') { console.error('error: unknown command ' + command); process.exit(2); }",
        "const answers = JSON.parse(readFileSync(new URL('answers.json', here), 'utf8'));",
        "const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');",
        "createInterface({input: process.stdin}).on('line', (line) => {",
        "    const call = JSON.parse(line);",
        "    if (call.id === undefined) return;",
        "    if (call.method === 'initialize') { send({id: call.id, result: {userAgent: 'fake'}}); send({method: 'skills/changed', params: {}}); return; }",
        "    const cursor = call.params && call.params.cursor;",
        "    const answer = answers[cursor ? call.method + ' ' + cursor : call.method];",
        "    if (answer === undefined) send({id: call.id, error: {code: -32601, message: 'unknown method ' + call.method}});",
        "    else if (answer && answer.error) send({id: call.id, error: answer.error});",
        "    else send({id: call.id, result: answer});",
        "});",
        '',
    ].join('\n'));
    if (isWindows) {
        const exe = join(dir, 'codex.cmd');
        writeFileSync(exe, ['@echo off', `"${process.execPath}" "%~dp0fake-codex.mjs" %*`, ''].join('\r\n'));
        return exe;
    }
    const exe = join(dir, 'codex');
    writeFileSync(exe, ['#!/bin/sh', `exec "${process.execPath}" "$(dirname "$0")/fake-codex.mjs" "$@"`, ''].join('\n'));
    chmodSync(exe, 0o755);
    return exe;
}
