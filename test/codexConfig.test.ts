// Codex's own files, the `-c` settings a run takes, and the Windows sandbox its config.toml sets.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { codexConfig, codexConfigFile, codexHome, codexWindowsSandbox } from '../dist/index.js';
import { tempDir } from './support.ts';

test('codexHome: CODEX_HOME when set, else ~/.codex', () => {
    assert.equal(codexHome({CODEX_HOME: '/data/codex'}, '/home/me'), '/data/codex');
    assert.equal(codexHome({}, '/home/me'), join('/home/me', '.codex'));
    assert.equal(codexConfigFile({}, '/home/me'), join('/home/me', '.codex', 'config.toml'));
});

test('codexConfig: each setting a -c, its value written as TOML', () => {
    assert.deepEqual(codexConfig({
        approval_policy: 'never',
        'mcp_servers.app.url': 'http://127.0.0.1:4000/mcp/a"b\\c',
        'mcp_servers.app.required': true,
        project_doc_max_bytes: 65_536,
    }), [
        '-c', 'approval_policy="never"',
        '-c', 'mcp_servers.app.url="http://127.0.0.1:4000/mcp/a\\"b\\\\c"',
        '-c', 'mcp_servers.app.required=true',
        '-c', 'project_doc_max_bytes=65536',
    ]);
    assert.deepEqual(codexConfig({}), []);
});

test('codexWindowsSandbox: the [windows] sandbox config.toml sets, in its table or dotted', () => {
    const file = join(tempDir(), 'config.toml');
    writeFileSync(file, [
        'model = "gpt-6-sol"',
        'sandbox = "not-this-one"',
        '',
        '[mcp_servers.node_repl]',
        'sandbox = "nor-this-one"',
        '',
        '[windows]',
        'sandbox = "elevated"',
        '',
        '[desktop]',
    ].join('\r\n'));
    assert.equal(codexWindowsSandbox(file), 'elevated');
    writeFileSync(file, 'windows.sandbox = \'unelevated\'\n[[profiles]]\nname = "x"\n');
    assert.equal(codexWindowsSandbox(file), 'unelevated');
});

test('codexWindowsSandbox: null when config.toml sets none, or there is none', () => {
    const file = join(tempDir(), 'config.toml');
    writeFileSync(file, '[windows]\n# sandbox = "elevated"\n');
    assert.equal(codexWindowsSandbox(file), null);
    assert.equal(codexWindowsSandbox(join(tempDir(), 'missing.toml')), null);
});
