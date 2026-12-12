// Writes test/codexAppServer.ts: the types of what Codex's app server is asked
// and answers, for the calls the harness makes of it, from `codex app-server
// generate-ts` of the Codex installed here (or the one given). The fixtures in
// test/support.ts are checked against them; the harness's own readers stay
// loose, as a user's Codex may be older or newer than the one they came from.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { locateAgent, runCommand } from '../dist/index.js';

/** The types kept, each with every type it uses: what the harness sends, and what it reads. */
const ROOTS = [
    'InitializeParams',
    'InitializeResponse',
    'v2/GetAccountParams',
    'v2/GetAccountResponse',
    'v2/GetAccountRateLimitsParams',
    'v2/GetAccountRateLimitsResponse',
    'v2/ModelListParams',
    'v2/ModelListResponse',
];

const OUT = new URL('../test/codexAppServer.ts', import.meta.url);

/** One type a generated file imports. */
const IMPORT = /^import type \{ (\w+) \} from "([^"]+)";$/;

const exe = process.argv[2] ?? locateAgent('codex');
if (!exe) throw new Error('Codex is not installed here: give the path to its executable.');

/** What Codex prints, run with `args`. Rejects when it exits with anything but 0. */
const run = async (args: string[]): Promise<string[]> => {
    const said: string[] = [];
    const {code, stderr} = await runCommand(exe, args, {onLine: (line) => said.push(line)});
    if (code !== 0) throw new Error(`codex ${args.join(' ')} exited with ${code}: ${stderr.trim()}`);
    return said;
};

const version = (await run(['--version'])).join(' ').trim();
const dir = mkdtempSync(join(tmpdir(), 'codex-types-'));
try {
    // Experimental methods and fields left out, as the harness asks for none.
    await run(['app-server', 'generate-ts', '--out', dir]);

    // Each type by its file, without `.ts`; one file declares one type, named as the file is.
    const kept = new Map<string, string>();
    const byName = new Map<string, string>();
    const keep = (file: string): void => {
        if (kept.has(file)) return;
        const name = file.split('/').at(-1) ?? file;
        const other = byName.get(name);
        if (other) throw new Error(`Two types are named ${name}: ${other} and ${file}.`);
        byName.set(name, file);
        kept.set(file, '');
        const lines = readFileSync(join(dir, `${file}.ts`), 'utf8').split('\n');
        const body: string[] = [];
        for (const line of lines) {
            if (/^\/\/ (GENERATED CODE|This file was generated)/.test(line)) continue;
            if (!line.startsWith('import')) {
                body.push(line);
                continue;
            }
            const used = IMPORT.exec(line);
            if (!used) throw new Error(`${file}.ts imports in a way this script does not read: ${line}`);
            keep(normalize(join(dirname(file), used[2])).replaceAll('\\', '/'));
        }
        kept.set(file, body.join('\n').trim());
    };
    for (const root of ROOTS) keep(root);

    writeFileSync(OUT, [
        '// What Codex\'s app server is asked and answers, for the calls the harness makes:',
        `// \`codex app-server generate-ts\` of ${version}, each type as it wrote it.`,
        '// Written by `npm run codex-types`: run it again rather than editing this.',
        '',
        [...kept.values()].join('\n\n'),
        '',
    ].join('\n'));
    console.log(`${kept.size} types from ${version} written to test/codexAppServer.ts.`);
} finally {
    rmSync(dir, {recursive: true, force: true});
}
